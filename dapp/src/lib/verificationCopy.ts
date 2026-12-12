// What we tell people about their GoodDollar verification, in one place, so
// every screen says the same thing. There are only two lengths:
//   a first-ever verification lasts 3 days;
//   every one after that lasts 6 months.
// We show a date ("Verified until 12 Jun 2027") rather than a countdown, and
// "Verify again" rather than "re-verify".
import type { IdentityStatus } from "@/lib/identity";

export type VerificationTone = "ok" | "warn" | "danger" | "neutral";

export interface VerificationCopy {
  tone: VerificationTone;
  /** Short line: a button label, a checklist row or a status title. */
  title: string;
  /** One or two sentences of why and what next. */
  body: string;
  /** The action to offer, or null when there's nothing to do. */
  cta: "Verify" | "Verify again" | null;
}

export const WHY_TWO_LENGTHS = "A first verification lasts 3 days. Verify again and it lasts 6 months.";

/** "12 Jun 2027" (en-GB, the format the app uses for dates). */
export function verificationDate(unix: number): string {
  return new Date(unix * 1000).toLocaleDateString("en-GB", { day: "numeric", month: "short", year: "numeric" });
}

/** "today", "tomorrow" or "in 5 days". */
export function inDays(days: number): string {
  return days <= 0 ? "today" : days === 1 ? "tomorrow" : `in ${days} days`;
}

export function verificationCopy(s: IdentityStatus): VerificationCopy {
  const until = s.verifiedUntil ? verificationDate(s.verifiedUntil) : null;
  switch (s.state) {
    case "none":
      return {
        tone: "neutral",
        title: "Verify to claim",
        body: "A one-time GoodDollar face check shows you're a real person. It takes about a minute.",
        cta: "Verify",
      };
    case "blacklisted":
      return {
        tone: "danger",
        title: "Not able to claim",
        body: "GoodDollar has paused this account, so it can't claim drops. Verifying again won't change that.",
        cta: null,
      };
    case "lapsed":
      return s.isProbation
        ? {
            tone: "danger",
            title: "Verify again to keep claiming",
            body: `You did the face check. ${WHY_TWO_LENGTHS}`,
            cta: "Verify again",
          }
        : {
            tone: "danger",
            title: "Your verification has ended",
            body: until
              ? `It ended on ${until}. Verifications last 6 months, so verify again to keep claiming.`
              : "Verifications last 6 months. Verify again to keep claiming.",
            cta: "Verify again",
          };
    case "verified":
      // A first verification is about to run out: the one time a countdown helps.
      if (s.isProbation) {
        return {
          tone: "warn",
          title: `Verified until ${until ?? "soon"}`,
          body: `Ends ${inDays(s.daysLeft)}. ${WHY_TWO_LENGTHS}`,
          cta: "Verify again",
        };
      }
      return {
        tone: "ok",
        title: until ? `Verified until ${until}` : "Verified",
        body: "You can claim drops and your daily UBI.",
        cta: null,
      };
  }
}
