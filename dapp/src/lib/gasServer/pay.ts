// Takes one signed request from a player's email wallet and pays to run it.
//
// The order matters: free checks first, then storage, then the chain, and money
// is only committed once a trial run works. A "no" also marks the request dead,
// so no other copy of it can still be sent (`final`). After `commit` the exact signed transaction is
// on record, so whatever happens next (a crash, a lost reply, a dead node) it's
// finished by `heal` or by the app asking again, never by signing another.

import { randomUUID } from "node:crypto";
import { decodeErrorResult, type Hex, type PrivateKeyAccount } from "viem";
import { ENTRY_POINT, ENTRY_POINT_ABI, decodeCalls, handleOpsData, type GasAnswer, type Refusal } from "@/lib/gas/op";
import { isBanned } from "@/lib/bans";
import { movesG } from "@/lib/paused";
import { getRedis, keys } from "@/lib/redis";
import { resendPaymentsOk } from "@/lib/resendServer";
import { SPONSOR_MAX_PER_DAY, SPONSOR_PER_PERSON, sponsorDay } from "@/lib/sponsorLimits";
import { GWEI, broadcast, feesFor, gasLimit, look, sign, tryCalls, tryOp, type View } from "./chain";
import { LIMITS, MAX_WAITING, MICRO, gasWallet, isOn, readMode, toMicro } from "./config";
import { check, type Checked } from "./validate";
import { finish, heal, follow, HEAL_AFTER_MS } from "./heal";
import {
  cancel, commit, db, lookUp, nextNonce, opRef, overRate, reserve, takeBack, waiting,
  type Counter, type Db, type OpRef, type Waiting,
} from "./store";

/** The answer, plus work to finish after replying (waiting for the receipt, tidying up). */
export type Paid = { answer: GasAnswer; later?: () => Promise<void> };

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
const SENT = (hash: Hex): Paid => ({ answer: { status: "sent", hash } });
const PENDING: Paid = { answer: { status: "pending" } };

class Refuse extends Error {
  constructor(public code: Refusal, public why: string, public data?: Hex) { super(`${code}: ${why}`); }
}

/** Log a refusal and count it for the admin page. Never holds up or changes the answer. */
function refused(d: Db | null, code: Refusal, why: string, sender = "", data?: Hex): Paid {
  console.warn("[gas] refused", code, why, sender);
  const count = async () => { await d?.hincrby(keys.gwStats(sponsorDay()), `no:${code}`, 1); };
  return { answer: { status: "refused", code, ...(data ? { data } : {}) }, later: d ? () => count().catch(() => {}) : undefined };
}

/** Ask our server to run this request. `ip` is already hashed. */
export async function pay(body: unknown, ip: string): Promise<Paid> {
  const c = await check(body);
  if (!c.ok) return refused(null, "bad_request", c.why);
  const { op, id } = c.value;
  const ref = opRef(id, op.sender, op.nonce, randomUUID());

  const account = gasWallet();
  if (!account) return refused(null, "unavailable", "no gas wallet", op.sender);
  let d: Db;
  try { d = db(); } catch { return refused(null, "unavailable", "storage", op.sender); }

  try {
    // Asked before? The same request always gets the same answer.
    const seen = await lookUp(d, id);
    if (seen?.st === "sent") return again(d, account, id, seen.tx!);
    if (seen?.st === "dead") return refused(null, "cancelled", "called off", op.sender);
    if (seen?.st === "lease" && (seen.till ?? 0) > Date.now()) return PENDING;

    if (!isOn(await readMode(), op.sender)) return refused(d, "off", "switch", op.sender);

    const minute = String(Math.floor(Date.now() / 60_000));
    const over = await Promise.all([
      overRate(d, keys.gwIp(ip, minute), LIMITS.ipPerMinute, 120),
      overRate(d, keys.gwIp(ip, sponsorDay()), LIMITS.ipPerDay, 36 * 3600),
      overRate(d, keys.gwTry(op.sender, minute), LIMITS.tryPerMinute, 120),
    ]);
    if (over.some(Boolean)) return refused(d, "slow_down", `rate ${over.indexOf(true)}`, op.sender);

    const ready = await prepare(d, account, c.value);
    return await send(d, account, c.value, ref, ready);
  } catch (e) {
    // Storage or the network failed before anything was committed, or it's a no
    // (send() deals with everything from the commit on).
    const no = e instanceof Refuse ? e : new Refuse("unavailable", e instanceof Error ? e.message.split("\n")[0].slice(0, 160) : "error");
    return await refuse(d, account, ref, no, op.sender);
  }
}

/** It's already on record. Say so, and make sure it really went out. */
const again = (d: Db, account: PrivateKeyAccount, id: Hex, tx: Hex): Paid => ({ ...SENT(tx), later: () => finish(d, account, id) });

/** Say no, and make it binding: give back what was counted and never send this request. */
async function refuse(d: Db, account: PrivateKeyAccount, ref: OpRef, no: Refuse, sender: string): Promise<Paid> {
  let final = false;
  try {
    const r = await cancel(d, ref);
    if (r.s === "sent") return again(d, account, ref.id, r.tx!); // another copy got there first
    final = r.s === "dead";
  } catch { /* can't promise: the app will ask us to call it off */ }
  const { answer, later } = refused(d, no.code, no.why, sender, no.data);
  return {
    answer: final && answer.status === "refused" ? { ...answer, final: true } : answer,
    later: async () => {
      if (!final) await cancel(d, ref).catch(() => {});
      await later?.();
      // A jammed queue refuses everyone, so a refusal has to be able to clear it.
      if (no.code === "unavailable") await heal(d, account);
    },
  };
}

type Ready = { view: View; joining: boolean; gas: bigint; data: Hex; queue: Waiting[]; next: number };

/** Everything that must be true before we spend: who, what, price, balance, and a trial run. */
async function prepare(d: Db, account: PrivateKeyAccount, { op, auth, kinds }: Checked): Promise<Ready> {
  let view!: View;
  let joining = false;
  const [queue, next] = await Promise.all([waiting(d, account.address), nextNonce(d, account.address)]);
  for (let i = 0; ; i++) {
    view = await look(account.address, op.sender);
    if (view.baseFee > BigInt(LIMITS.maxBaseFeeGwei) * GWEI) throw new Refuse("unavailable", `price ${view.baseFee / GWEI} gwei`);
    if (!view.root) throw new Refuse("unverified", "not verified");
    if (view.account === "other") throw new Refuse("unavailable", "another account contract");
    joining = view.account === "new";
    if (op.nonce < view.opNonce) throw new Refuse("stale", "nonce used");
    const authOk = !joining || (!!auth && auth.nonce === view.txCount);
    if (op.nonce === view.opNonce && authOk) break;
    // The app may be a block ahead of this node (it just finished another action).
    if (i === 4) throw new Refuse("stale", authOk ? "nonce ahead" : "authorization");
    await sleep(700);
  }

  if (movesG(kinds) && (await isBanned(getRedis(), view.root!))) throw new Refuse("paused", "paused player");
  if (kinds.includes("resend") && !(await resendPaymentsOk(decodeCalls(op.callData) ?? [], op.sender))) throw new Refuse("bad_request", "not our resend");

  // Some may be on chain already and only waiting to be written down.
  const ahead = queue.filter((w) => w.nonce >= view.walletNonce);
  if (ahead.length >= MAX_WAITING) throw new Refuse("unavailable", "queue full");

  const data = handleOpsData(op, account.address);
  const gas = gasLimit(op, data, joining);
  // A node checks we could pay the most every waiting transaction might cost.
  const most = gas * feesFor(view.baseFee).maxFeePerGas + BigInt(ahead.reduce((n, w) => n + (w.cost ?? 0) * 2, 0)) * (10n ** 18n / BigInt(MICRO));
  if (view.balance < most) throw new Refuse("unavailable", "gas wallet is low");

  const [first, whole] = await Promise.all([tryCalls(op, joining), tryOp(op, account.address, joining)]);
  if (first !== null) {
    // Once more, in case that node hadn't seen the step before this one yet.
    await sleep(1_200);
    const action = await tryCalls(op, joining);
    if (action !== null) throw new Refuse("reverted", "the action would fail", action);
  }
  if (whole !== null) {
    const why = entryPointSays(whole);
    if (why.includes("AA25")) throw new Refuse("stale", why);
    throw new Refuse(why.includes("AA24") ? "bad_request" : "unavailable", why);
  }
  return { view, joining, gas, data, queue, next };
}

function entryPointSays(data: Hex): string {
  try {
    const e = decodeErrorResult({ abi: ENTRY_POINT_ABI, data });
    return String((e.args as readonly unknown[] | undefined)?.[1] ?? e.errorName);
  } catch { return `entry point ${data.slice(0, 10)}`; }
}

function counters(root: string, cost: number, joining: boolean): Counter[] {
  const day = sponsorDay();
  const list: Counter[] = [
    // Shared with the Alchemy path, so switching between them never resets anyone's day.
    { name: "person", key: keys.sponsorWho(root, day), amount: 1, max: SPONSOR_PER_PERSON },
    { name: "day", key: keys.sponsorDay(day), amount: 1, max: SPONSOR_MAX_PER_DAY },
    { name: "budget", key: keys.gwBudget(day), amount: cost, max: LIMITS.dailyCelo * MICRO },
    { name: "celo", key: keys.gwWho(root, day), amount: cost, max: LIMITS.personCelo * MICRO },
  ];
  if (joining) list.push({ name: "join", key: keys.gwJoin(day), amount: cost, max: LIMITS.dailyJoinCelo * MICRO });
  return list;
}

/** Reserve, sign, record, broadcast. */
async function send(d: Db, account: PrivateKeyAccount, { id, auth }: Checked, ref: OpRef, r: Ready): Promise<Paid> {
  const fees = feesFor(r.view.baseFee);
  const cost = toMicro(r.gas * (r.view.baseFee + fees.maxPriorityFeePerGas));

  const got = await reserve(d, ref, counters(r.view.root!, cost, r.joining));
  if (got.s === "sent") return again(d, account, id, got.tx!);
  if (got.s === "pending") return PENDING;
  if (got.s === "dead") throw new Refuse("cancelled", "called off");
  if (got.s === "busy") throw new Refuse("busy", "another action with this nonce");
  // Only the number of actions is shared with Alchemy; past our own CELO caps, Alchemy may still pay.
  if (got.s === "over") throw new Refuse(got.which === "person" ? "limit" : "unavailable", `over ${got.which}`);
  if (got.s !== "ok") throw new Refuse("unavailable", `reserve ${got.s}`);

  // Sign for the next nonce, then record it only if it's still the next one.
  // Someone else being faster just means signing again with the number after.
  let nonce = Math.max(r.next, r.view.walletNonce);
  let signed: Awaited<ReturnType<typeof sign>> | null = null;
  for (let i = 0; i < 20 && !signed; i++) {
    let s: Awaited<ReturnType<typeof sign>>;
    try { s = await sign(account, nonce, fees, { to: ENTRY_POINT, data: r.data, gas: r.gas, auth: r.joining ? auth : undefined }); }
    catch (e) { throw new Refuse("unavailable", `sign ${e instanceof Error ? e.message.split("\n")[0].slice(0, 80) : ""}`); }
    let done;
    try { done = await commit(d, account.address, ref, { nonce, chainNonce: r.view.walletNonce, tx: s.tx, raw: s.raw, cost }); }
    catch { return { ...PENDING, later: () => finish(d, account, id) }; } // may have been recorded: asking again tells
    if (done.s === "ok") signed = s;
    else if (done.s === "retry") nonce = done.next!;
    else if (done.s === "sent") return again(d, account, id, done.tx!);
    else return PENDING; // called off, or taken over by another ask, meanwhile
  }
  if (!signed) throw new Refuse("unavailable", "too busy");

  const out = await broadcast(signed.raw);
  if (out.is === "refused") {
    const back = await takeBack(d, account.address, nonce, signed.tx).catch(() => null);
    if (back?.s === "ok") throw new Refuse("unavailable", `node: ${out.why}`);
    return { ...PENDING, later: () => finish(d, account, id) };
  }
  if (out.is === "unknown") console.warn("[gas] broadcast unsure", out.why, signed.tx);
  const { tx } = signed;
  const stuck = r.queue.some((w) => Date.now() - w.at > HEAL_AFTER_MS);
  return { ...SENT(tx), later: async () => { if (stuck) await heal(d, account); await follow(d, account, nonce, tx); } };
}

/**
 * The app calls a request off, so it can safely try another way. Once this says
 * "cancelled" our server can never send it, even if an earlier ask is still running.
 */
export async function callOff(body: unknown, ip: string): Promise<Paid> {
  const c = await check(body);
  if (!c.ok) return refused(null, "bad_request", c.why);
  try {
    const d = db();
    // Far above the limit for sending: calling off costs us nothing, and someone
    // told to slow down needs it to get on with their day.
    if (await overRate(d, keys.gwIp(ip, `off${Math.floor(Date.now() / 60_000)}`), LIMITS.ipPerMinute * 10, 120)) return PENDING;
    const r = await cancel(d, opRef(c.value.id, c.value.op.sender, c.value.op.nonce, ""));
    const account = gasWallet();
    if (r.s === "sent") return account ? again(d, account, c.value.id, r.tx!) : SENT(r.tx!);
    return { answer: { status: "refused", code: "cancelled", final: true } };
  } catch { return PENDING; } // can't promise anything
}
