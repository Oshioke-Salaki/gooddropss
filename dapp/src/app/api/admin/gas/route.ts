import { NextRequest, NextResponse, after } from "next/server";
import { isAdminAuthed } from "@/lib/adminAuth";
import { ownerOnly } from "@/lib/ownerOnly";
import { gasWallet, parseMode, saveMode } from "@/lib/gasServer/config";
import { heal } from "@/lib/gasServer/heal";
import { lowBalance, readStatus } from "@/lib/gasServer/status";
import { db } from "@/lib/gasServer/store";

export const runtime = "nodejs";
export const maxDuration = 60;
const headers = { "Cache-Control": "private, no-store" };

// GET /api/admin/gas         → how our gas server is doing
// GET /api/admin/gas?low=1   → { low } only: is the gas wallet running out?
export async function GET(req: NextRequest) {
  if (!(await isAdminAuthed())) return NextResponse.json({ error: "Not authorised" }, { status: 403 });
  try {
    if (req.nextUrl.searchParams.get("low") === "1") return NextResponse.json({ low: await lowBalance() }, { headers });
    const d = db();
    const status = await readStatus(d);
    const account = gasWallet();
    if (status.stuck && account) after(() => heal(d, account)); // looking is enough to fix it
    return NextResponse.json(status, { headers });
  } catch {
    return NextResponse.json({ error: "Couldn't load it. Refresh to try again." }, { status: 503 });
  }
}

// POST /api/admin/gas { mode, share, testers } → who our gas server pays for. Owner only.
export async function POST(req: NextRequest) {
  const denied = await ownerOnly("Only the owner wallet can change this.");
  if (denied) return denied;
  const mode = parseMode(await req.json().catch(() => null));
  if (!mode) return NextResponse.json({ error: "Check the wallet addresses: one per line, each starting with 0x." }, { status: 400 });
  if (mode.mode !== "off" && !gasWallet()) return NextResponse.json({ error: "Add GAS_WALLET_PRIVATE_KEY on Vercel first." }, { status: 409 });
  try { await saveMode(mode); }
  catch { return NextResponse.json({ error: "Couldn't save. Try again." }, { status: 503 }); }
  return NextResponse.json({ ok: true, mode }, { headers });
}
