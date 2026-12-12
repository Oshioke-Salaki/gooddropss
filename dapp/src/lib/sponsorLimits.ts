// Daily limits on sponsored (free) transactions, per UTC day. Shared by the
// policy webhook that enforces them (api/sponsor/approve) and the endpoint
// that tells a player how many they have left (api/sponsor/left).

/** Per person, by identity root (all their linked wallets). */
export const SPONSOR_PER_PERSON = Number(process.env.SPONSOR_PER_PERSON ?? 40);
/** Everyone together. */
export const SPONSOR_MAX_PER_DAY = Number(process.env.SPONSOR_MAX_PER_DAY ?? 2000);

/** The UTC day a counter belongs to, e.g. "2026-12-12". */
export const sponsorDay = (now = new Date()) => now.toISOString().slice(0, 10);
