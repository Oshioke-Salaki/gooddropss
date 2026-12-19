// One request for the Money in & out page: the withdrawals card, the history and
// the money-added card all read /api/admin/cashouts. Cards mounting together
// share the request in flight instead of each asking for it.

let inflight: Promise<unknown> | null = null;

export function loadMoney<T>(force = false): Promise<T> {
  if (force || !inflight) {
    const p: Promise<unknown> = fetch("/api/admin/cashouts", { cache: "no-store" }).then(async (r) => {
      if (!r.ok) throw new Error(String(r.status));
      return r.json();
    });
    inflight = p;
    // Forget it once settled, so the next visit reads fresh numbers.
    p.finally(() => { setTimeout(() => { if (inflight === p) inflight = null; }, 1000); }).catch(() => {});
  }
  return inflight as Promise<T>;
}
