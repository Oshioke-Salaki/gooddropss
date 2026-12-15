// The seeding wallet's public address. Client-safe: sponsors approve it, and
// the leaderboard leaves it out (it isn't a player). Empty until configured.
const raw = process.env.NEXT_PUBLIC_AON_SEEDER ?? "";
export const AON_SEEDER: string = /^0x[0-9a-fA-F]{40}$/.test(raw) ? raw.toLowerCase() : "";
