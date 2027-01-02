// Shared sign-in with partner apps that also use Magic.
//
// A Magic Dedicated Wallet belongs to the app (publishable key) that created it,
// so a partner's user has no wallet here. Rather than migrate identities, we
// let them sign in with the partner's OWN key from our domain: same email, same
// wallet, and whatever GoodDollar verification that wallet has, no linking tx.
// Not every partner user is verified: GoodDollar's first scan lasts only 3
// days (many Moonshard players are lapsed on it and renew here with the normal
// Verify popup), and people who used a wallet app there have no verified email
// wallet at all (their scan here says "twin"; they should use that app).
// Each partner adds our domain to their Magic allowlist; we do the same for them.
//
// Partners:
//   Moonshard  configured by NEXT_PUBLIC_PARTNER_* env vars (live since Nov 2026).
//              Keeps the original connector id so signed-in sessions survive.
//   GoodCash   built in (Dec 2026). Their publishable key is public by design;
//              NEXT_PUBLIC_GOODCASH_SIGNIN=0 hides it without a code change.
//   GoodBuildIt built in (Dec 2026), goodbuildit.xyz. NEXT_PUBLIC_GOODBUILD_SIGNIN=0
//              hides it; sponsorship off until NEXT_PUBLIC_GOODBUILD_SPONSOR=1.

export interface PartnerConfig {
  /** Short stable id, used to remember which door someone came through. */
  id: string;
  /** The wagmi connector id for this partner's Magic instance. */
  connectorId: string;
  /** The partner's Magic PUBLISHABLE key (pk_live_…). Safe to expose. */
  key: string;
  name: string;
  /** Partner's site, for the "don't have an account?" nudge. */
  url: string;
  /** Logo for the sign-in row. Any absolute URL or /public path. */
  logo: string;
  /** How their users relate to the partner: "If you already play Moonshard" / "use GoodCash". */
  verb: "play" | "use";
  /** Gas sponsorship for this partner's wallets (off until a real account has done a sponsored send). */
  sponsor: boolean;
}

/** Every partner connector id starts with this, so any of them is recognisable as Magic. */
const PARTNER_PREFIX = "magic-partner";

/** Moonshard's original connector id. Kept as is: changing it would sign people out. */
export const PARTNER_CONNECTOR_ID = PARTNER_PREFIX;

const GOODCASH_KEY = "pk_live_A00E3B635C27F3C1";
const GOODBUILD_KEY = "pk_live_91FE3DEB7B88DD59";

function buildPartners(): PartnerConfig[] {
  const list: PartnerConfig[] = [];
  const envKey = process.env.NEXT_PUBLIC_PARTNER_MAGIC_KEY;
  if (envKey) {
    list.push({
      id: "moonshard",
      connectorId: PARTNER_CONNECTOR_ID,
      key: envKey,
      name: process.env.NEXT_PUBLIC_PARTNER_NAME || "our partner app",
      url: process.env.NEXT_PUBLIC_PARTNER_URL || "",
      logo: process.env.NEXT_PUBLIC_PARTNER_LOGO_URL || "",
      verb: "play",
      sponsor: process.env.NEXT_PUBLIC_PARTNER_SPONSOR === "1",
    });
  }
  if (process.env.NEXT_PUBLIC_GOODCASH_SIGNIN !== "0" && envKey !== GOODCASH_KEY) {
    list.push({
      id: "goodcash",
      connectorId: `${PARTNER_PREFIX}-goodcash`,
      key: GOODCASH_KEY,
      name: "GoodCash",
      url: "https://goodcash.xyz",
      logo: "/partners/goodcash.svg",
      verb: "use",
      sponsor: process.env.NEXT_PUBLIC_GOODCASH_SPONSOR === "1",
    });
  }
  if (process.env.NEXT_PUBLIC_GOODBUILD_SIGNIN !== "0" && envKey !== GOODBUILD_KEY) {
    list.push({
      id: "goodbuild",
      connectorId: `${PARTNER_PREFIX}-goodbuild`,
      key: GOODBUILD_KEY,
      name: "GoodBuildIt",
      url: "https://goodbuildit.xyz",
      logo: "/partners/goodbuild.png",
      verb: "use",
      sponsor: process.env.NEXT_PUBLIC_GOODBUILD_SPONSOR === "1",
    });
  }
  return list;
}

export const PARTNERS: PartnerConfig[] = buildPartners();

export function partnerByConnector(connectorId: string | undefined | null): PartnerConfig | undefined {
  return connectorId ? PARTNERS.find((p) => p.connectorId === connectorId) : undefined;
}

export function partnerById(id: string | undefined | null): PartnerConfig | undefined {
  return id ? PARTNERS.find((p) => p.id === id) : undefined;
}

/** A partner's Magic connector (configured or not: a leftover session still counts). */
export function isPartnerConnector(connectorId: string | undefined | null): boolean {
  return !!connectorId && connectorId.startsWith(PARTNER_PREFIX);
}

/** Ours or a partner's Magic wallet: email sign-in, confirms without a popup. */
export function isMagicConnector(connectorId: string | undefined | null): boolean {
  return connectorId === "magic" || isPartnerConnector(connectorId);
}

// Which door the user came through last time. A partner user shouldn't have to
// find their row on every visit: the sheet opens on their path directly.
// Stored as "gooddrops" or "partner:<id>"; the older plain "partner" meant Moonshard.
const LAST_LOGIN_KEY = "gd:lastLogin";
export type LoginSource = "gooddrops" | `partner:${string}`;

export function rememberLogin(source: LoginSource) {
  try { localStorage.setItem(LAST_LOGIN_KEY, source); } catch { /* private mode */ }
}

/** The partner someone last signed in through, if it's still offered. */
export function lastPartner(): PartnerConfig | undefined {
  try {
    const v = localStorage.getItem(LAST_LOGIN_KEY);
    if (v === "partner") return partnerById("moonshard");
    if (v?.startsWith("partner:")) return partnerById(v.slice("partner:".length));
    return undefined;
  } catch { return undefined; }
}

/** Has anyone signed in on this device before? The raw value, or null. */
export function lastLogin(): string | null {
  try { return localStorage.getItem(LAST_LOGIN_KEY); } catch { return null; }
}
