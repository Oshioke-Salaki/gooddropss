// Count a hunt-streak week and write its payout list. Read-only: one GET to the
// public /api/comp/streak route, which applies the rules (see src/lib/huntStreak.ts).
// It never sends anything; paying is a separate, reviewed step.
//
//   node scripts/hunt-streak-week.mjs 1              # week 1, once it has ended
//   node scripts/hunt-streak-week.mjs 1 --preview    # the week so far, no file written
//   node scripts/hunt-streak-week.mjs 1 --base http://localhost:3100
//
// Writes scripts/streak-week<N>-payouts.json: one row per qualifier with their
// identity (the payout wallet), username, days, finds, hiders and prize. Rows
// whose finds all came from ONE hider are flagged for a fair-play look before
// paying: that's the pattern of two people trading drops to qualify.
import { writeFileSync, existsSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const args = process.argv.slice(2);
const n = Number(args.find((a) => /^\d$/.test(a)));
const preview = args.includes("--preview");
const base = args.includes("--base") ? args[args.indexOf("--base") + 1] : "https://www.gooddrops.xyz";
const force = args.includes("--overwrite");
if (![1, 2, 3].includes(n)) { console.error("Which week? node scripts/hunt-streak-week.mjs 1|2|3 [--preview]"); process.exit(1); }

const res = await fetch(`${base}/api/comp/streak?week=${n}&t=${Date.now()}`, { cache: "no-store" });
if (!res.ok) { console.error(`The streak count didn't load (HTTP ${res.status}).`); process.exit(1); }
const s = await res.json();
const w = s.week;

const pad = (x, k) => String(x).padEnd(k);
console.log(`Hunt streak week ${w.n} · ${w.label} · ${s.phase}${s.final ? " (final)" : ""}`);
console.log(`${s.players.length} players found a ${w.minDropG}+ G$ drop this week · ${s.qualifiedCount} found on ${w.daysNeeded}+ days`);
console.log(`Each qualifier: ${s.shareG.toLocaleString()} G$ (pot ${w.potG.toLocaleString()}, cap ${w.capG.toLocaleString()}) · total ${s.totalG.toLocaleString()} G$\n`);

const rows = s.players.filter((p) => p.qualified).map((p) => ({
  root: p.root, username: p.username, days: p.days.length, finds: p.finds, hiders: p.hiders,
  g: s.shareG, check: p.hiders < 2 ? "all finds from one hider" : null,
}));
for (const r of rows) {
  console.log(`${pad(r.username ? "@" + r.username : r.root, 24)} ${r.days} days · ${pad(r.finds + " finds", 9)} · ${r.hiders} hiders  ${r.check ? "CHECK: " + r.check : ""}`);
}
const near = s.players.filter((p) => !p.qualified && p.days.length === w.daysNeeded - 1).length;
if (near) console.log(`\n${near} more found on ${w.daysNeeded - 1} days.`);

if (preview) process.exit(0);
if (!s.final) {
  console.error(`\nWeek ${w.n} isn't final yet (it ends ${new Date(w.endsAt * 1000).toISOString()}, final 2 minutes later). Use --preview to look.`);
  process.exit(1);
}
const out = join(dirname(fileURLToPath(import.meta.url)), `streak-week${w.n}-payouts.json`);
if (existsSync(out) && !force) { console.error(`\n${out} already exists. Pass --overwrite to replace it.`); process.exit(1); }
writeFileSync(out, JSON.stringify({
  week: w.n, label: w.label, paid: w.paid, countedAt: new Date().toISOString(),
  shareG: s.shareG, totalG: s.totalG, qualifiers: rows.length, flagged: rows.filter((r) => r.check).length, rows,
}, null, 2));
console.log(`\nSaved ${out}`);
