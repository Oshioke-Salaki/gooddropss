import { test, expect, type Browser, type Page } from "@playwright/test";
import { SignClient } from "@walletconnect/sign-client";
import dns from "node:dns";

// Signing in inside Valora, from tap to the admin page. A stand-in wallet pairs
// over the real WalletConnect relay, so this needs internet. It approves with a
// public address and holds no key: it can connect, never sign.
//
// Writes to the server's Redis, so only run it against a production build backed
// by a throwaway one (see e2e-api/README.md), started with ADMIN_PASSWORD set:
//   E2E_VALORA=1 E2E_ADMIN_PASSWORD=... E2E_BASE_URL=http://localhost:3100 npx playwright test valora
//
// Some mobile carriers can't look up the relay (that's the failure these screens
// handle). On such a network pass its address, found through a public resolver:
//   E2E_RELAY_IP=$(dig +short relay.walletconnect.org @1.1.1.1 | head -1)
const RELAY = "relay.walletconnect.org", RELAY_IP = process.env.E2E_RELAY_IP;
if (RELAY_IP) {
  test.use({ launchOptions: { args: [`--host-resolver-rules=MAP ${RELAY} ${RELAY_IP}`] } });
  const lookup = dns.lookup;
  dns.lookup = ((host: string, options: dns.LookupOptions, cb: (...a: unknown[]) => void) =>
    host === RELAY ? (options.all ? cb(null, [{ address: RELAY_IP, family: 4 }]) : cb(null, RELAY_IP, 4))
      : lookup(host, options, cb as never)) as typeof dns.lookup;
}
const PASSWORD = process.env.E2E_ADMIN_PASSWORD ?? "";
const PLAYER = process.env.E2E_HUNTER ?? "0xc2c2885a36ccf297bea31be2ff2fdc13101b21f1";
const OTHER = "0x00000000000000000000000000000000000e2e01";

const IOS = "Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko)";
const VALORA_IOS = `${IOS} Mobile/15E148`;
const SAFARI = `${IOS} Version/18.0 Mobile/15E148 Safari/604.1`;
const VALORA_ANDROID = "Mozilla/5.0 (Linux; Android 14; SM-A145F Build/UP1A; wv) AppleWebKit/537.36 (KHTML, like Gecko) Version/4.0 Chrome/131.0.0.0 Mobile Safari/537.36";

test.skip(!process.env.E2E_VALORA || /gooddrops\.xyz/.test(process.env.E2E_BASE_URL ?? ""), "needs a throwaway server");
test.describe.configure({ mode: "serial" });

async function openSheet(browser: Browser, userAgent: string, before?: (p: Page) => Promise<void>) {
  const ctx = await browser.newContext({ userAgent, viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true });
  const page = await ctx.newPage();
  await page.addInitScript(() => { localStorage.setItem("gd_onboarded", "1"); });
  const errors: string[] = [];
  page.on("pageerror", (e) => errors.push(e.message));
  await before?.(page);
  await page.goto("/leaderboard", { waitUntil: "domcontentloaded" });
  await tapSignIn(page);
  return { ctx, page, errors };
}
async function tapSignIn(page: Page) {
  // Taps again if the first landed while the page was still starting (seen once in 100+ runs).
  await expect(async () => {
    if (!(await page.getByRole("dialog").count())) await page.getByRole("button", { name: /^sign in$/i }).first().click();
    await expect(page.getByRole("dialog")).toBeVisible({ timeout: 3000 });
  }).toPass({ timeout: 20_000 });
}
const connectButton = (p: Page) => p.getByRole("button", { name: "Connect with Valora" });
const email = (p: Page) => p.getByPlaceholder("Your email address");
const partner = (p: Page) => p.getByRole("button", { name: /^Continue with (?!email|Google)/ });

async function admin(page: Page) {
  const login = await page.request.post("/api/admin/login", { data: { password: PASSWORD } });
  expect(login.status()).toBe(200);
  const r = await page.request.get("/api/admin/valora");
  expect(r.status()).toBe(200);
  return r.json();
}

/** Tap Connect, then answer the pairing as a wallet called `name`. */
async function answer(page: Page, name: string, address: string | null) {
  let projectId = "";
  page.on("websocket", (w) => { projectId ||= new URL(w.url()).searchParams.get("projectId") ?? ""; });
  await connectButton(page).click();
  const link = page.getByRole("link", { name: "Open Valora" });
  await expect(link).toBeVisible();
  const href = (await link.getAttribute("href"))!;
  expect(href).toMatch(/^celo:\/\/wallet\/wc\?uri=wc%3A/);
  await expect.poll(() => projectId).not.toBe("");
  const wallet = await SignClient.init({
    projectId, metadata: { name, description: "e2e", url: "https://example.org", icons: [] },
    customStoragePrefix: `e2e-${Date.now()}`, logger: "silent",
  });
  const asked = new Promise<void>((res, rej) => wallet.once("session_proposal", async ({ id, params }) => {
    try {
      if (!address) { await wallet.reject({ id, reason: { code: 5000, message: "User rejected." } }); return res(); }
      const ns = { ...params.requiredNamespaces.eip155, ...params.optionalNamespaces?.eip155 };
      await wallet.approve({ id, namespaces: { eip155: {
        accounts: [`eip155:42220:${address}`], chains: ["eip155:42220"], methods: ns.methods ?? ["eth_sendTransaction", "personal_sign"], events: ns.events ?? ["chainChanged", "accountsChanged"],
      } } });
      res();
    } catch (e) { rej(e); }
  }));
  await wallet.pair({ uri: decodeURIComponent(href.split("uri=")[1]) });
  await asked;
}

for (const [phone, ua] of [["iPhone", VALORA_IOS], ["Android", VALORA_ANDROID]] as const) {
  test(`${phone}: inside Valora, only the Valora button is offered`, async ({ browser }) => {
    const { ctx, page, errors } = await openSheet(browser, ua);
    await expect(connectButton(page)).toBeEnabled();
    await expect(email(page)).toHaveCount(0);
    await expect(partner(page)).toHaveCount(0);
    expect(errors).toEqual([]);
    await ctx.close();
  });
}

test("outside Valora nothing is hidden", async ({ browser }) => {
  const { ctx, page } = await openSheet(browser, SAFARI);
  await expect(email(page)).toBeVisible();
  await expect(page.getByRole("button", { name: "Continue with Google" })).toBeVisible();
  await expect(connectButton(page)).toHaveCount(0);
  await ctx.close();
});

test("someone who last used a partner account still starts at the Valora button", async ({ browser }) => {
  const { ctx, page } = await openSheet(browser, VALORA_IOS, (p) =>
    p.addInitScript(() => { localStorage.setItem("gd:lastLogin", "partner:goodcash"); }));
  await expect(connectButton(page)).toBeVisible();
  await expect(email(page)).toHaveCount(0);
  await ctx.close();
});

test("a network that can't reach WalletConnect: email appears, and survives the reload", async ({ browser }) => {
  const { ctx, page } = await openSheet(browser, VALORA_IOS, async (p) => {
    await p.routeWebSocket(/walletconnect/, (ws) => ws.close());
    await p.route(/walletconnect\.(com|org)|reown/, (r) => r.abort());
  });
  await connectButton(page).click();
  await expect(email(page)).toBeVisible({ timeout: 40_000 });
  await expect(page.getByRole("dialog").getByText(/Try Wi-Fi/)).toBeVisible();
  await page.reload({ waitUntil: "domcontentloaded" });
  await tapSignIn(page);
  await expect(email(page)).toBeVisible();
  await expect(connectButton(page)).toBeVisible();
  await ctx.close();
});

test("Start over brings email back", async ({ browser }) => {
  const { ctx, page } = await openSheet(browser, VALORA_IOS);
  await connectButton(page).click();
  await page.getByRole("button", { name: "Start over" }).click();
  await expect(email(page)).toBeVisible();
  await expect(connectButton(page)).toBeEnabled();
  await email(page).fill("someone@example.com");
  await expect(page.getByRole("button", { name: "Continue with email" })).toBeEnabled();
  await ctx.close();
});

test("declined in Valora: says so and offers email", async ({ browser }) => {
  const { ctx, page } = await openSheet(browser, VALORA_IOS);
  await answer(page, "Valora", null);
  await expect(page.getByRole("dialog").getByText(/didn't approve it in Valora/)).toBeVisible();
  await expect(email(page)).toBeVisible();
  await ctx.close();
});

test("approved in Valora: signed in, recorded once, and on the admin page", async ({ browser }) => {
  const { ctx, page, errors } = await openSheet(browser, VALORA_IOS);
  const reports: string[] = [];
  page.on("request", (r) => { if (r.url().endsWith("/api/valora/seen") && r.postData()?.includes("address")) reports.push(r.postData()!); });
  await answer(page, "Valora", PLAYER);
  await expect(page.getByRole("button", { name: /^sign in$/i })).toHaveCount(0);
  await expect.poll(() => reports.length).toBe(1);
  const sent = JSON.parse(reports[0]);
  expect([sent.address.toLowerCase(), sent.via]).toEqual([PLAYER.toLowerCase(), "wallet"]);
  // Another page, then a reload: still signed in, not reported twice.
  await page.goto("/", { waitUntil: "domcontentloaded" });
  await page.reload({ waitUntil: "domcontentloaded" });
  await page.waitForTimeout(4000);
  expect(reports).toHaveLength(1);

  const { report, steps } = await admin(page);
  const me = report.list.find((p: { wallet: string }) => p.wallet === PLAYER.toLowerCase());
  expect(me.hidden + me.found).toBeGreaterThan(0);
  expect(report.people).toBe(1);
  expect(steps.connected).toBe(1);
  expect(steps.failed_declined).toBe(1);
  expect(steps.failed_walletconnect_start + steps.failed_timeout).toBe(1);

  await page.goto("/admin/valora", { waitUntil: "domcontentloaded" });
  await expect(page.getByRole("heading", { name: "Valora" })).toBeVisible();
  await expect(page.getByText(/of 1 have hidden or found a drop/)).toBeVisible();
  expect(errors).toEqual([]);
  await ctx.close();
});

test("another wallet app is never counted as Valora", async ({ browser }) => {
  const { ctx, page } = await openSheet(browser, VALORA_IOS);
  await answer(page, "MetaMask Wallet", OTHER);
  await expect(page.getByRole("button", { name: /^sign in$/i })).toHaveCount(0);
  await page.waitForTimeout(3000);
  const { report } = await admin(page);
  expect(report.people).toBe(1);
  expect(report.otherSignIns).toBe(0);
  await ctx.close();
});

test("the public endpoint refuses junk and the admin one needs the password", async ({ request }) => {
  const post = (data: unknown) => request.post("/api/valora/seen", { data: data as object }).then((r) => r.status());
  expect(await post({ step: "hacked" })).toBe(400);
  expect(await post({ address: "0x123", via: "wallet" })).toBe(400);
  expect(await post({ address: OTHER, via: "admin" })).toBe(400);
  expect(await post({ step: "opened", pad: "x".repeat(400) })).toBe(413);
  expect((await request.get("/api/admin/valora")).status()).toBe(403);
});
