import { NextRequest, NextResponse } from "next/server";
import { createClient } from "@supabase/supabase-js";

export const runtime = "nodejs";

// Server-only Supabase client (service role — never exposed to the browser).
function admin() {
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL;
  const key = process.env.SUPABASE_SERVICE_ROLE_KEY;
  if (!url || !key) return null;
  return createClient(url, key, { auth: { persistSession: false } });
}

// Slows down anyone trying lots of emails. Counted in memory, so each server
// instance keeps its own tally. Generous, because phone networks share addresses.
const MAX_TRIES = 30;
const WINDOW_MS = 10 * 60 * 1000;
const MAX_VISITORS = 10_000;
const tries = new Map<string, number[]>();

function tooManyTries(ip: string): boolean {
  const now = Date.now();
  const recent = (tries.get(ip) ?? []).filter((t) => now - t < WINDOW_MS);
  const blocked = recent.length >= MAX_TRIES;
  if (!blocked) recent.push(now);
  // Re-inserting keeps active visitors at the end, so the oldest go first.
  tries.delete(ip);
  tries.set(ip, recent);
  if (tries.size > MAX_VISITORS) tries.delete(tries.keys().next().value!);
  return blocked;
}

// POST /api/lookup  { email }
// Returns the legacy Focus-Pet account for this email so the UI knows which
// wallet provider to present. Only privy/web3auth accounts can be migrated via
// this email flow (minipay users hold self-custody wallets, no email).
export async function POST(req: NextRequest) {
  try {
    const ip = req.headers.get("x-real-ip") ?? req.headers.get("x-forwarded-for")?.split(",")[0]?.trim() ?? "unknown";
    if (tooManyTries(ip)) {
      return NextResponse.json(
        { error: "Too many tries. Please wait a few minutes and try again." },
        { status: 429, headers: { "Retry-After": "600" } },
      );
    }

    const { email } = await req.json();
    if (!email || typeof email !== "string" || email.length > 254 || !/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email)) {
      return NextResponse.json({ error: "Enter a valid email" }, { status: 400 });
    }

    const supabase = admin();
    if (!supabase) return NextResponse.json({ error: "Lookup unavailable" }, { status: 503 });

    const { data, error } = await supabase
      .from("users")
      .select("email, auth_type, wallet_address")
      // Exact match only: a pattern match would let % and _ find other people.
      // Emails are stored in lowercase.
      .eq("email", email.trim().toLowerCase())
      .maybeSingle();

    if (error) {
      console.error("[lookup]", error);
      return NextResponse.json({ error: "Lookup failed — try again" }, { status: 500 });
    }

    if (!data) {
      return NextResponse.json({ found: false });
    }

    const authType = String(data.auth_type ?? "").toLowerCase();
    const migratable = authType === "privy" || authType === "web3auth";

    return NextResponse.json({
      found: true,
      migratable,
      authType,
      wallet: (data.wallet_address ?? "").toLowerCase() || null,
    });
  } catch (e) {
    console.error("[lookup]", e);
    return NextResponse.json({ error: "Internal error" }, { status: 500 });
  }
}
