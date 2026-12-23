import { NextRequest, NextResponse } from "next/server";
import { ACCOUNT_RE, ADDR_RE, ID_RE, cashOutEnabled, cashOutPaused, gc, getOrder, store, underLimit } from "@/lib/goodcashServer";
import { followAgain, sendAgain } from "@/lib/resendServer";
import { isBanned } from "@/lib/bans";
import { clientIp } from "@/lib/eventAuth";
import { PAUSED_SEND_MESSAGE } from "@/lib/paused";
import { getRedis } from "@/lib/redis";

export const runtime = "nodejs";
export const maxDuration = 60;

const NO_STORE = { "Cache-Control": "private, no-store" };
const fail = (error: string, status: number, code: string) => NextResponse.json({ error, code }, { status, headers: NO_STORE });
type Ctx = { params: Promise<{ id: string }> };

// POST /api/cashout/:id/again { wallet, bankCode?, accountNumber? }
// → the one payment that sends a returned withdrawal to the bank again. Without
// bank details it goes to the same account. As with a new withdrawal, no signature
// is needed here: only the wallet itself can make the payment.
export async function POST(req: NextRequest, { params }: Ctx) {
  if (!cashOutEnabled()) return fail("Withdrawals aren't available yet.", 404, "off");
  const { id } = await params;
  let b: Record<string, unknown>;
  try { b = await req.json(); } catch { return fail("Invalid request", 400, "invalid_request"); }
  const wallet = typeof b.wallet === "string" ? b.wallet : "";
  const bankCode = typeof b.bankCode === "string" ? b.bankCode.trim() : "";
  const accountNumber = typeof b.accountNumber === "string" ? b.accountNumber.trim() : "";
  const newAccount = !!bankCode || !!accountNumber;
  if (!ID_RE.test(id) || !ADDR_RE.test(wallet) || (newAccount && (!bankCode || bankCode.length > 20 || !ACCOUNT_RE.test(accountNumber)))) {
    return fail("Something's missing. Go back and check the details.", 400, "invalid_request");
  }
  if (await cashOutPaused()) return fail("Withdrawals are taking a short break. Your money is safe in your wallet. Please try again soon.", 503, "paused");
  const s = store();
  if (!s) return fail("Withdrawals are busy right now. Please try again in a moment.", 503, "unavailable");
  if (!(await underLimit(s, "again-ip", clientIp(req.headers), 20, 600))) return fail("Too many tries. Wait a few minutes and try again.", 429, "rate_limited");

  const o = await getOrder(s, id);
  if (!o || o.wallet.toLowerCase() !== wallet.toLowerCase()) return fail("We couldn't find that withdrawal.", 404, "not_found");
  if (await isBanned(getRedis(), o.root)) return fail(PAUSED_SEND_MESSAGE, 403, "account_paused");

  let recipient: { bankCode: string; accountNumber: string; accountName: string } | undefined;
  if (newAccount) {
    // The bank's own name for the account, never one the app sends us.
    const name = await gc<{ accountName?: string }>("/v1/banks/verify", { method: "POST", body: { bankCode, accountNumber } });
    if (!name.ok && name.error.code !== "bank_account_not_found") return fail(name.error.message, name.error.status, name.error.code);
    if (!name.ok || !name.data.accountName) return fail("We couldn't find that account. Check the bank and the number.", 400, "bank_account_not_found");
    recipient = { bankCode, accountNumber, accountName: name.data.accountName };
  }
  const r = await sendAgain(o, recipient);
  return r.ok ? NextResponse.json({ order: r.order }, { status: 201, headers: NO_STORE }) : fail(r.error, r.status, r.code);
}

// GET /api/cashout/:id/again → how that payment is doing.
export async function GET(_req: NextRequest, { params }: Ctx) {
  const { id } = await params;
  if (!ID_RE.test(id)) return fail("Not found", 404, "not_found");
  try {
    const v = await followAgain(id);
    return v ? NextResponse.json(v, { headers: NO_STORE }) : fail("Not found", 404, "not_found");
  } catch { return fail("Try again", 503, "unavailable"); }
}
