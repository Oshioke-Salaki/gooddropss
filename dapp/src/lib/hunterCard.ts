// What a hunter's share card and X post say. Pure, so the server-drawn card
// (app/hunter/[address]/opengraph-image) and the post text can't disagree.
//
// The card is a flex: who you are, one line that grows with what you've done,
// then your best numbers. Every post tags the same accounts (X_HANDLES).
import { formatG$, X_HANDLES, X_HASHTAGS } from "@/lib/utils";

export interface HunterNumbers {
  /** Drops found (claimed), across every linked wallet. */
  finds: number;
  foundWei: bigint;
  biggestWei: bigint;
  /** Drops hidden for other people. */
  hidden: number;
}

export function hunterNumbers(p: {
  dropsClaimed: { amount: bigint }[];
  dropsCreated: { amount: bigint }[];
}): HunterNumbers {
  let foundWei = 0n, biggestWei = 0n;
  for (const d of p.dropsClaimed) { foundWei += d.amount; if (d.amount > biggestWei) biggestWei = d.amount; }
  return { finds: p.dropsClaimed.length, foundWei, biggestWei, hidden: p.dropsCreated.length };
}

/** "Hey, I'm Dorinda." Usernames only: an address isn't a name. */
export function hello(username?: string | null): string {
  return username ? `Hey, I'm ${username}.` : "Hey, I'm a GoodDrops hunter.";
}

/** One line that levels up with what they've done. */
export function headline(n: HunterNumbers): string {
  const drops = (k: number) => `${k.toLocaleString("en-US")} drop${k === 1 ? "" : "s"}`;
  if (n.finds >= 100) return `${drops(n.finds)} found. I don't miss.`;
  if (n.finds >= 25) return `${drops(n.finds)} found in the wild. Still hunting.`;
  if (n.finds >= 5) return "I hunt real money hidden in the real world.";
  if (n.finds >= 1) return "I just found real G$ hidden in the wild.";
  if (n.hidden >= 1) return "I hide real G$ around town for people to find.";
  return "I just joined the hunt for real G$.";
}

export interface CardStat { value: string; label: string }

/** Up to three numbers worth showing off; zeros are left out. */
export function cardStats(n: HunterNumbers): CardStat[] {
  const out: CardStat[] = [];
  if (n.finds) out.push({ value: n.finds.toLocaleString("en-US"), label: n.finds === 1 ? "drop found" : "drops found" });
  if (n.foundWei > 0n) out.push({ value: `${formatG$(n.foundWei)} G$`, label: "found so far" });
  if (n.biggestWei > 0n && n.finds > 1) out.push({ value: `${formatG$(n.biggestWei)} G$`, label: "biggest find" });
  if (n.hidden) out.push({ value: n.hidden.toLocaleString("en-US"), label: n.hidden === 1 ? "drop hidden" : "drops hidden" });
  return out.slice(0, 3);
}

const TAGS = `${X_HANDLES}\n${X_HASHTAGS}`;

/** The post for "Flex on X": the numbers in words, then an invite. */
export function flexPost(n: HunterNumbers): string {
  if (n.finds >= 1) {
    const found = n.foundWei > 0n ? ` and ${formatG$(n.foundWei)} G$` : "";
    return `I've found ${n.finds.toLocaleString("en-US")} drop${n.finds === 1 ? "" : "s"}${found} hidden in the real world on GoodDrops.\n\nThink you can find more? Come hunt with me.\n\n${TAGS}`;
  }
  if (n.hidden >= 1) {
    return `I've hidden ${n.hidden.toLocaleString("en-US")} G$ drop${n.hidden === 1 ? "" : "s"} for people to find on GoodDrops.\n\nGo find them before someone else does.\n\n${TAGS}`;
  }
  return `I just joined the hunt for real G$ hidden around the world on GoodDrops.\n\nCome hunt with me.\n\n${TAGS}`;
}

/** The post after building a new avatar. */
export function lookPost(username?: string | null): string {
  const who = username ? `I'm ${username} and this` : "This";
  return `New look, same hunt. ${who} is how I hunt real G$ on GoodDrops.\n\nCome hunt with me.\n\n${TAGS}`;
}
