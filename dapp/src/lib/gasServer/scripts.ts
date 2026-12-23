// The gas server's memory: small Redis scripts, each running as one
// uninterruptible step, so two requests can never both take the last free slot,
// the same nonce or the same signed request.
//
// One signed request (an "op", known by its hash) moves through:
//   (nothing) → lease → sent → done
//   (nothing) or lease → dead   we said no, or the app called it off: it can never be sent
// Only `commit` moves an op to "sent", and only that step hands out the gas
// wallet's next nonce, together with the exact signed bytes. So a crash at any
// point leaves either nothing, or everything needed to finish the job: there
// are no gaps in the nonces and nothing is ever signed twice for one op.
//
// Every script is safe to repeat: our Redis client retries once when a reply is
// lost, and the second run must answer the same as the first.
// Money is counted in millionths of a CELO, small enough for Lua's numbers.

const PRELUDE = `
local function int(n) return string.format('%.0f', n) end
local function num(k) return tonumber(redis.call('GET', k) or '0') or 0 end
local function op(k) local v = redis.call('GET', k) if v then return cjson.decode(v) end return nil end
local function put(k, r, ttl) redis.call('SET', k, cjson.encode(r), 'EX', ttl) end
local function giveBack(r)
  for _, c in ipairs(r.counts or {}) do if num(c[1]) > 0 then redis.call('INCRBY', c[1], int(-tonumber(c[2]))) end end
end
local function dropSlot(k, id) if redis.call('GET', k) == id then redis.call('DEL', k) end end
`;

/** How long we remember a request, so a repeat always gets the same answer. */
const KEEP_S = 2 * 86_400;
/** Must stay under heal's HEAL_AFTER_MS. */
const TAKE_BACK_MS = 11_000;

/**
 * KEYS: op, slot, then one counter per limit.
 * ARGV: id, token, now(ms), leaseMs, slotTtlS, counterTtlS, then per counter: name, amount, max.
 * → {s:"ok"} | {s:"sent",tx} | {s:"pending"} | {s:"dead"} | {s:"busy"} | {s:"over",which}
 */
export const RESERVE = `${PRELUDE}
local id, tok, now = ARGV[1], ARGV[2], tonumber(ARGV[3])
local r = op(KEYS[1])
if r then
  if r.st == 'sent' then return cjson.encode({s='sent', tx=r.tx}) end
  if r.st == 'dead' then return cjson.encode({s='dead'}) end
  if r.tok ~= tok then
    if r.till > now then return cjson.encode({s='pending'}) end
    r.tok = tok
  end
  r.till = now + tonumber(ARGV[4])
  put(KEYS[1], r, ${KEEP_S})
  redis.call('SET', KEYS[2], id, 'EX', ARGV[5])
  return cjson.encode({s='ok'})
end
local held = redis.call('GET', KEYS[2])
if held and held ~= id then
  -- Another request with this nonce. It keeps the place while it's alive; one
  -- whose server died before sending gives it up.
  local hk = string.sub(KEYS[1], 1, -#id - 1) .. held
  local h = op(hk)
  if h and (h.st == 'sent' or (h.st == 'lease' and h.till > now)) then return cjson.encode({s='busy'}) end
  if h and h.st == 'lease' then giveBack(h) put(hk, {st='dead'}, 3600) end
end
local counts = {}
for i = 3, #KEYS do
  local a = 7 + (i - 3) * 3
  local name, amount, max = ARGV[a], tonumber(ARGV[a + 1]), tonumber(ARGV[a + 2])
  if num(KEYS[i]) + amount > max then return cjson.encode({s='over', which=name}) end
  counts[#counts + 1] = {KEYS[i], int(amount), name}
end
for _, c in ipairs(counts) do
  redis.call('INCRBY', c[1], c[2])
  if redis.call('TTL', c[1]) < 0 then redis.call('EXPIRE', c[1], ARGV[6]) end
end
put(KEYS[1], {st='lease', tok=tok, till=now + tonumber(ARGV[4]), counts=counts}, ${KEEP_S})
redis.call('SET', KEYS[2], id, 'EX', ARGV[5])
return cjson.encode({s='ok'})
`;

/**
 * Never send this request: the app called it off, or we're saying no. Making a
 * "no" binding matters: another copy of the same request may still be at work.
 * KEYS: op, slot. ARGV: id. → {s:"sent",tx} | {s:"dead"}
 */
export const CANCEL = `${PRELUDE}
local r = op(KEYS[1])
if r and r.st == 'sent' then return cjson.encode({s='sent', tx=r.tx}) end
if r and r.st == 'lease' then giveBack(r) end
put(KEYS[1], {st='dead'}, 3600)
dropSlot(KEYS[2], ARGV[1])
return cjson.encode({s='dead'})
`;

/**
 * Take the gas wallet's next nonce and record the signed transaction, before it's
 * broadcast. Refuses unless the nonce it was signed with is still the next one.
 * KEYS: op, next, out. ARGV: token, nonce, chainNonce, tx, raw, now(ms), id, slot, cost.
 * → {s:"ok"} | {s:"retry",next} | {s:"sent",tx} | {s:"lost"}
 */
export const COMMIT = `${PRELUDE}
local r = op(KEYS[1])
if not r then return cjson.encode({s='lost'}) end
if r.st == 'sent' then return cjson.encode({s=(r.tx == ARGV[4]) and 'ok' or 'sent', tx=r.tx}) end
if r.st ~= 'lease' or r.tok ~= ARGV[1] then return cjson.encode({s='lost'}) end
local n = tonumber(ARGV[2])
local next = math.max(num(KEYS[2]), tonumber(ARGV[3]))
if n ~= next then return cjson.encode({s='retry', next=next}) end
redis.call('SET', KEYS[2], int(next + 1))
redis.call('HSET', KEYS[3], int(n), cjson.encode({tx=ARGV[4], all={ARGV[4]}, raw=ARGV[5], at=tonumber(ARGV[6]), op=KEYS[1], id=ARGV[7], slot=ARGV[8], cost=tonumber(ARGV[9])}))
r.st = 'sent' r.tx = ARGV[4] r.n = n r.tok = nil r.till = nil
put(KEYS[1], r, ${KEEP_S})
return cjson.encode({s='ok'})
`;

/**
 * Every node flatly refused the transaction, so it can't run: take the op back.
 * The last nonce is simply reused; an earlier one is marked void so \`heal\` fills
 * it with an empty transaction and the ones behind it aren't stuck.
 * Too late once \`heal\` may have picked it up. KEYS: next, out. ARGV: nonce, tx, now(ms).
 */
export const TAKE_BACK = `${PRELUDE}
local v = redis.call('HGET', KEYS[2], ARGV[1])
if not v then return cjson.encode({s='gone'}) end
local e = cjson.decode(v)
if e.void or e.tx ~= ARGV[2] or #e.all > 1 then return cjson.encode({s=e.void and 'ok' or 'gone'}) end
if tonumber(ARGV[3]) - e.at > ${TAKE_BACK_MS} then return cjson.encode({s='gone'}) end
local r = op(e.op)
if r and r.st == 'sent' then giveBack(r) redis.call('DEL', e.op) end
dropSlot(e.slot, e.id)
redis.call('HSET', KEYS[2], ARGV[1], cjson.encode({void=true, at=e.at, all={}}))
local next = num(KEYS[1])
while next > 0 do
  local last = redis.call('HGET', KEYS[2], int(next - 1))
  if not last then break end
  local l = cjson.decode(last)
  if not l.void or #l.all > 0 then break end
  redis.call('HDEL', KEYS[2], int(next - 1))
  next = next - 1
  redis.call('SET', KEYS[1], int(next))
end
return cjson.encode({s='ok'})
`;

/** A replacement for the same nonce, recorded before it's broadcast. KEYS: out. ARGV: nonce, oldTx, newTx, raw, isEmpty. */
export const REPLACE = `${PRELUDE}
local v = redis.call('HGET', KEYS[1], ARGV[1])
if not v then return cjson.encode({s='gone'}) end
local e = cjson.decode(v)
if e.tx == ARGV[3] then return cjson.encode({s='ok'}) end
if (e.tx or '') ~= ARGV[2] then return cjson.encode({s='gone'}) end
local all = {}
for _, h in ipairs(e.all) do all[#all + 1] = h end
all[#all + 1] = ARGV[3]
e.all = all e.tx = ARGV[3] e.raw = ARGV[4]
if ARGV[5] == '1' then e.empty = true end
redis.call('HSET', KEYS[1], ARGV[1], cjson.encode(e))
if e.op and ARGV[5] ~= '1' then
  local r = op(e.op)
  if r and r.st == 'sent' then r.tx = ARGV[3] put(e.op, r, ${KEEP_S}) end
end
return cjson.encode({s='ok'})
`;

/**
 * This nonce is used up on chain: swap the reserved cost for the real one and
 * write the day's figures. Runs once per nonce.
 * If something else used the nonce (our own empty transaction, or one we have no
 * record of), the request can't run any more, so it's dead: tell the app so.
 * Otherwise remember the version that was mined, which may not be the newest.
 * KEYS: out, stats, done. ARGV: nonce, realCost, result (ok | failed | empty | lost), minedTx or ''.
 */
export const SETTLE = `${PRELUDE}
local v = redis.call('HGET', KEYS[1], ARGV[1])
if not v then return cjson.encode({s='gone'}) end
local e = cjson.decode(v)
redis.call('HDEL', KEYS[1], ARGV[1])
if num(KEYS[3]) <= tonumber(ARGV[1]) then redis.call('SET', KEYS[3], int(tonumber(ARGV[1]) + 1)) end
local cost = tonumber(ARGV[2])
if e.op then
  dropSlot(e.slot, e.id)
  local r = op(e.op)
  if r and r.counts then
    for _, c in ipairs(r.counts) do
      if (c[3] == 'budget' or c[3] == 'join' or c[3] == 'celo') and redis.call('EXISTS', c[1]) == 1 then redis.call('INCRBY', c[1], int(cost - tonumber(c[2]))) end
    end
    r.counts = nil r.done = ARGV[3]
    if ARGV[3] == 'empty' or ARGV[3] == 'lost' then r.st = 'dead' r.tx = nil elseif ARGV[4] ~= '' then r.tx = ARGV[4] end
    put(e.op, r, ${KEEP_S})
  end
end
redis.call('HINCRBY', KEYS[2], ARGV[3], 1)
redis.call('HINCRBY', KEYS[2], 'spent', int(cost))
redis.call('EXPIRE', KEYS[2], ${40 * 86_400})
return cjson.encode({s='ok'})
`;

/**
 * A nonce we handed out but have no record of (storage lost it): mark it void so
 * it gets filled and nothing behind it is stuck. Never one that's settled: a node
 * running behind can make it look unused. KEYS: next, out, done. ARGV: nonce, now(ms).
 */
export const FILL = `${PRELUDE}
if num(KEYS[1]) > tonumber(ARGV[1]) and num(KEYS[3]) <= tonumber(ARGV[1]) and redis.call('HEXISTS', KEYS[2], ARGV[1]) == 0 then
  redis.call('HSET', KEYS[2], ARGV[1], cjson.encode({void=true, at=tonumber(ARGV[2]), all={}}))
end
return cjson.encode({s='ok'})
`;
