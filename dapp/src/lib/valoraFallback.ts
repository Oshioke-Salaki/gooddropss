// Inside Valora, people sign in with their Valora wallet. Email and partner
// sign-in stay hidden until connecting has failed once, so nobody ends up with a
// second wallet by accident and nobody is locked out when Valora can't connect.

const KEY = "gd:valora:failed";

/** Did connecting with Valora already fail in this visit? (Kept across the "Reload and try again" reload.) */
export function valoraHasFailed(): boolean {
  try { return sessionStorage.getItem(KEY) === "1"; } catch { return false; }
}

export function rememberValoraFailed(): void {
  try { sessionStorage.setItem(KEY, "1"); } catch { /* private mode: lasts until the page reloads */ }
}

/** Show email and partner sign-in? Always outside Valora; inside, only if its own door failed or doesn't exist. */
export function showOtherSignIns(o: { inValora: boolean; canConnectValora: boolean; failed: boolean }): boolean {
  return !o.inValora || !o.canConnectValora || o.failed;
}
