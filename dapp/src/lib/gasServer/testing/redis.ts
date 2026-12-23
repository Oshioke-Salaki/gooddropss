// Test only: a small Redis that runs our real Lua scripts, in memory.
// Set GAS_TEST_REDIS_PORT to run the same tests against a real Redis instead.

import net from "node:net";
// @ts-expect-error no types published
import * as fengari from "fengari";
import type { Db } from "../store";

const { lua, lauxlib, lualib, to_luastring, to_jsstring } = fengari;

type Entry = { v: string | Map<string, string>; until?: number };
export interface TestDb extends Db { hget(k: string, f: string): Promise<string | null>; put(k: string, v: string): Promise<void>; flush(): Promise<void>; ttl(k: string): Promise<number>; close(): void }

export function testRedis(): TestDb {
  return process.env.GAS_TEST_REDIS_PORT ? realRedis(Number(process.env.GAS_TEST_REDIS_PORT)) : fakeRedis();
}

function fakeRedis(): TestDb {
  const m = new Map<string, Entry>();
  const at = (k: string) => { const e = m.get(k); if (e?.until && e.until <= Date.now()) { m.delete(k); return undefined; } return e; };
  const hash = (k: string) => { let e = at(k); if (!e) m.set(k, (e = { v: new Map() })); return e.v as Map<string, string>; };
  const asInt = (s: string) => { if (!/^-?\d+$/.test(s)) throw new Error("ERR value is not an integer or out of range"); return Number(s); };
  const cmd = (name: string, ...a: string[]): string | number | null | string[] => {
    const [k] = a;
    switch (name.toUpperCase()) {
      case "GET": return (at(k)?.v as string) ?? null;
      case "SET": {
        const nx = a.includes("NX"); const ex = a.indexOf("EX");
        if (nx && at(k)) return null;
        m.set(k, { v: a[1], until: ex > 0 ? Date.now() + asInt(a[ex + 1]) * 1000 : undefined });
        return "OK";
      }
      case "DEL": return m.delete(k) ? 1 : 0;
      case "EXISTS": return at(k) ? 1 : 0;
      case "INCRBY": { const e = at(k); const n = asInt((e?.v as string) ?? "0") + asInt(a[1]); m.set(k, { v: String(n), until: e?.until }); return n; }
      case "TTL": { const e = at(k); return !e ? -2 : e.until ? Math.round((e.until - Date.now()) / 1000) : -1; }
      case "EXPIRE": { const e = at(k); if (!e) return 0; e.until = Date.now() + asInt(a[1]) * 1000; return 1; }
      case "HGET": return hash(k).get(a[1]) ?? null;
      case "HSET": hash(k).set(a[1], a[2]); return 1;
      case "HDEL": return hash(k).delete(a[1]) ? 1 : 0;
      case "HEXISTS": return hash(k).has(a[1]) ? 1 : 0;
      case "HINCRBY": { const n = asInt(hash(k).get(a[1]) ?? "0") + asInt(a[2]); hash(k).set(a[1], String(n)); return n; }
      case "HGETALL": return [...hash(k)].flat();
      case "FLUSHALL": m.clear(); return "OK";
      default: throw new Error(`fake redis: ${name}`);
    }
  };
  return wrap(async (...a) => cmd(a[0], ...a.slice(1)), async (script, keys, args) => runLua(script, keys, args, cmd), () => {});
}

/* eslint-disable @typescript-eslint/no-explicit-any */
function runLua(script: string, keys: string[], args: string[], cmd: (n: string, ...a: string[]) => unknown): unknown {
  const L = lauxlib.luaL_newstate();
  lualib.luaL_openlibs(L);
  const push = (v: any): void => {
    if (v === null || v === undefined) lua.lua_pushnil(L);
    else if (typeof v === "string") lua.lua_pushstring(L, to_luastring(v));
    else if (typeof v === "number") lua.lua_pushnumber(L, v);
    else if (typeof v === "boolean") lua.lua_pushboolean(L, v ? 1 : 0);
    else {
      lua.lua_newtable(L);
      for (const [k, x] of Array.isArray(v) ? v.map((x, i) => [i + 1, x]) : Object.entries(v)) { if (typeof k === "number") lua.lua_pushinteger(L, k); else push(k); push(x); lua.lua_settable(L, -3); }
    }
  };
  const read = (i: number): any => {
    const t = lua.lua_type(L, i);
    if (t === lua.LUA_TNIL) return null;
    if (t === lua.LUA_TBOOLEAN) return !!lua.lua_toboolean(L, i);
    if (t === lua.LUA_TNUMBER) return lua.lua_tonumber(L, i);
    if (t === lua.LUA_TSTRING) return to_jsstring(lua.lua_tostring(L, i));
    const o: Record<string, any> = {}; let n = 0, list = true;
    const abs = lua.lua_absindex(L, i);
    lua.lua_pushnil(L);
    while (lua.lua_next(L, abs)) { const k = read(-2); if (typeof k !== "number") list = false; o[k] = read(-1); n++; lua.lua_pop(L, 1); }
    return n && list ? Object.keys(o).sort((a, b) => +a - +b).map((k) => o[k]) : o;
  };
  const fn = (name: string, f: () => any) => { lua.lua_pushcfunction(L, () => { push(f()); return 1; }); lua.lua_setfield(L, -2, to_luastring(name)); };
  lua.lua_newtable(L);
  fn("call", () => {
    const a = Array.from({ length: lua.lua_gettop(L) }, (_, i) => read(i + 1));
    // As Redis does: numbers become text the way Lua 5.1 prints them.
    const r = cmd(a[0], ...a.slice(1).map((x) => (typeof x === "number" ? String(Number(x.toPrecision(14))) : String(x))));
    return r === null ? false : r;
  });
  lua.lua_setglobal(L, to_luastring("redis"));
  lua.lua_newtable(L);
  fn("encode", () => JSON.stringify(read(1)));
  fn("decode", () => JSON.parse(read(1)));
  lua.lua_setglobal(L, to_luastring("cjson"));
  push(keys); lua.lua_setglobal(L, to_luastring("KEYS"));
  push(args); lua.lua_setglobal(L, to_luastring("ARGV"));
  if (lauxlib.luaL_dostring(L, to_luastring(script))) throw new Error(`lua: ${to_jsstring(lua.lua_tostring(L, -1))}`);
  return read(-1);
}
/* eslint-enable @typescript-eslint/no-explicit-any */

type Send = (...a: string[]) => Promise<unknown>;
function wrap(send: Send, evalFn: (s: string, k: string[], a: string[]) => Promise<unknown>, close: () => void): TestDb {
  return {
    eval: evalFn,
    get: (k) => send("GET", k),
    put: async (k, v) => { await send("SET", k, v); },
    set: (k, v, o) => send("SET", k, v, "NX", "EX", String(o.ex)),
    del: (k) => send("DEL", k),
    incr: async (k) => Number(await send("INCRBY", k, "1")),
    expire: (k, s) => send("EXPIRE", k, String(s)),
    ttl: async (k) => Number(await send("TTL", k)),
    hincrby: (k, f, n) => send("HINCRBY", k, f, String(n)),
    hget: async (k, f) => (await send("HGET", k, f)) as string | null,
    hgetall: async (k) => {
      const a = (await send("HGETALL", k)) as string[];
      return a.length ? Object.fromEntries(a.flatMap((x, i) => (i % 2 ? [] : [[x, a[i + 1]]]))) : null;
    },
    flush: async () => { await send("FLUSHALL"); },
    close,
  };
}

/** Just enough of Redis's protocol to talk to a real one. */
function realRedis(port: number): TestDb {
  const s = net.connect(port, "127.0.0.1");
  const wait: { ok: (v: unknown) => void; no: (e: Error) => void }[] = [];
  let buf = Buffer.alloc(0);
  const parse = (i: number): [unknown, number] | null => {
    const end = buf.indexOf("\r\n", i);
    if (end < 0) return null;
    const line = buf.toString("utf8", i + 1, end), next = end + 2;
    switch (String.fromCharCode(buf[i])) {
      case "+": return [line, next];
      case "-": return [new Error(line), next];
      case ":": return [Number(line), next];
      case "$": { const n = Number(line); if (n < 0) return [null, next]; if (buf.length < next + n + 2) return null; return [buf.toString("utf8", next, next + n), next + n + 2]; }
      default: { const out: unknown[] = []; let p = next; for (let k = 0; k < Number(line); k++) { const r = parse(p); if (!r) return null; out.push(r[0]); p = r[1]; } return [out, p]; }
    }
  };
  s.on("data", (d) => {
    buf = Buffer.concat([buf, d]);
    for (let r = parse(0); buf.length && r; r = buf.length ? parse(0) : null) { buf = buf.subarray(r[1]); const w = wait.shift()!; if (r[0] instanceof Error) w.no(r[0]); else w.ok(r[0]); }
  });
  const send: Send = (...a) => new Promise((ok, no) => { wait.push({ ok, no }); s.write(`*${a.length}\r\n${a.map((x) => `$${Buffer.byteLength(x)}\r\n${x}\r\n`).join("")}`); });
  return wrap(send, (script, k, a) => send("EVAL", script, String(k.length), ...k, ...a), () => s.destroy());
}
