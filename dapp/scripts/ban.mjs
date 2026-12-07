// Pause or unpause a player from claiming drops (proven GPS faking only).
//
//   node scripts/ban.mjs list
//   node scripts/ban.mjs add    <username|0xaddress> [...more] [--reason "why"]
//   node scripts/ban.mjs remove <username|0xaddress> [...more]
//
// Bans are by GoodDollar identity root, so every wallet linked to the same
// verified face is covered. Paused players can't claim, earn no competition
// points and don't show in Rankings. Nothing is announced; the player sees
// "This account has been paused from claiming drops" only when they try to claim.
// Reads UPSTASH_* from .env.local (the production database).

import { readFileSync } from "node:fs";
import { Redis } from "@upstash/redis";
import { createPublicClient, http } from "viem";
import { celo } from "viem/chains";

const env = {};
for (const l of readFileSync(new URL("../.env.local", import.meta.url), "utf8").split("\n")) {
  const m = l.match(/^([A-Z0-9_]+)=(.*)$/); if (m) env[m[1]] = m[2].replace(/^["']|["']$/g, "").trim();
}
const redis = new Redis({ url: env.UPSTASH_REDIS_REST_URL, token: env.UPSTASH_REDIS_REST_TOKEN });
const chain = createPublicClient({ chain: celo, transport: http("https://forno.celo.org") });
const KEY = "gd:banned";
const META = "gd:banned:meta";
const IDENTITY = "0xC361A6E67822a0EDc17D899227dd9FC50BD62F42";
const ABI = [{ name: "getWhitelistedRoot", type: "function", stateMutability: "view", inputs: [{ name: "user", type: "address" }], outputs: [{ name: "root", type: "address" }] }];
const ZERO = "0x0000000000000000000000000000000000000000";

async function rootOf(who) {
  let addr = who.trim();
  if (!/^0x[0-9a-fA-F]{40}$/.test(addr)) {
    const found = await redis.get(`gd:username:${addr.replace(/^@/, "").toLowerCase()}`);
    if (!found) throw new Error(`No player called "${who}"`);
    addr = String(found);
  }
  addr = addr.toLowerCase();
  const root = String(await chain.readContract({ address: IDENTITY, abi: ABI, functionName: "getWhitelistedRoot", args: [addr] })).toLowerCase();
  return root && root !== ZERO ? root : addr;
}

async function nameOf(root) {
  const p = await redis.get(`gd:profile:${root}`);
  return p?.username ? `@${p.username}` : "(no username)";
}

const argv = process.argv.slice(2);
const ri = argv.indexOf("--reason");
const reason = ri >= 0 ? (argv.splice(ri, 2)[1] ?? "") : "Faked GPS location to claim drops";
const [cmd, ...who] = argv;
if (cmd === "list") {
  const all = (await redis.smembers(KEY)) ?? [];
  if (!all.length) console.log("Nobody is paused.");
  for (const r of all) console.log(r, await nameOf(r));
} else if ((cmd === "add" || cmd === "remove") && who.length) {
  for (const w of who) {
    const root = await rootOf(w);
    if (cmd === "add") {
      await redis.sadd(KEY, root);
      await redis.hset(META, { [root]: JSON.stringify({ at: Math.floor(Date.now() / 1000), reason }) });
    } else {
      await redis.srem(KEY, root);
      await redis.hdel(META, root);
    }
    console.log(`${cmd === "add" ? "Paused" : "Unpaused"} ${w} -> root ${root} ${await nameOf(root)}`);
  }
  console.log("Rankings and the competition pick this up within about a minute.");
} else {
  console.log("Usage: node scripts/ban.mjs list | add <who...> | remove <who...>");
  process.exit(1);
}
