"use client";
import { useCallback, useEffect, useState } from "react";
import { useAccount, useConnect } from "wagmi";
import type { Connector } from "wagmi";
import { celo } from "viem/chains";
import { Link2, Loader2, Mail } from "lucide-react";
import { isValoraBrowser } from "@/lib/valora";
import { countValoraStep } from "@/lib/valoraClient";
import { rememberValoraFailed, showOtherSignIns, valoraHasFailed } from "@/lib/valoraFallback";
import { clearValoraPairingLink, useValoraPairingLink } from "@/components/ValoraDeepLink";
import { PARTNERS, isMagicConnector, lastPartner, rememberLogin, type PartnerConfig } from "@/lib/partner";
import { countPartnerStep } from "@/lib/partnerClient";
import { track } from "@/lib/analytics";
import { magicOf, type LazyMagicExtras } from "@/lib/lazyMagicConnector";
import { AuthSheet } from "@/components/auth/AuthSheet";
import { OptionRow } from "@/components/auth/OptionRow";
import { WalletSelectModal } from "@/components/auth/WalletSelectModal";

// Login sheet. We collect the email ourselves and hand it straight to Magic, so
// Magic only ever renders its OTP *code* screen — never its generic "Sign-in
// with Email" address step, which is off-brand and an extra click.
//
// Everything runs against the Magic instance the CONNECTOR owns. Spinning up a
// second Magic instance is what broke this flow before: two instances race over
// the same session and the connector ends up not seeing the login.
type MagicSdk = {
  auth?: {
    loginWithEmailOTP: (o: { email: string; showUI: boolean }) => Promise<unknown>;
  };
  oauth2?: {
    loginWithRedirect: (o: { provider: string; redirectURI: string }) => Promise<unknown>;
  };
};

// The filled pill for a sheet's main action (email, partner, Valora).
const PRIMARY = "w-full h-12 rounded-full text-white text-[15px]/none flex items-center justify-center gap-2 motion-safe:transition-colors";

// How long "Connect with Valora" may take to open Valora before we say so.
const VALORA_OPEN_TIMEOUT_MS = 20_000;
// How long WalletConnect may take to be ready (it starts as the page loads).
const VALORA_START_TIMEOUT_MS = 10_000;

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;


// Magic rejects with these when the user simply closes/cancels its OTP dialog —
// that's not an error worth shouting about.
function isUserCancel(e: unknown): boolean {
  const c = (e as { code?: string | number } | null)?.code;
  return c === -32603 || c === "MAGIC_LINK_FAILED_VERIFICATION" || c === 4001;
}

// Best-effort brand name for the injected provider, so the button reads
// "Connect Valora" / "Connect MiniPay" instead of a generic "Connect wallet".
function injectedWalletName(): string {
  if (typeof window === "undefined") return "your wallet";
  const eth = (window as { ethereum?: Record<string, unknown> }).ethereum;
  if (!eth) return "your wallet";
  if (eth.isValora) return "Valora";
  if (eth.isMiniPay) return "MiniPay";
  if (eth.isMetaMask) return "MetaMask";
  return "your wallet";
}

const FIELD =
  // pl-11 = 44px, clearing the absolutely-positioned Mail icon (16px inset + 16px wide).
  // No backdrop-filter here: the fill is opaque so it blurred nothing, and it made the
  // input its own stacking context — which painted it over the icon sitting beside it.
  "w-full h-12 pl-11 pr-5 rounded-full bg-surface text-base/none text-heading " +
  "placeholder:text-nav-muted outline-none focus:ring-2 focus:ring-brand/30 " +
  "motion-safe:transition-shadow disabled:opacity-50";

export function AuthModal({ open, onClose }: { open: boolean; onClose: () => void }) {
  const { connect, connectAsync, connectors, isPending, reset } = useConnect();
  const { isConnected } = useAccount();

  const [view, setView] = useState<"main" | "wallets" | "partner">("main");
  const [pendingId, setPendingId] = useState<string | null>(null);
  const [googleBusy, setGoogleBusy] = useState(false);
  const [emailBusy, setEmailBusy] = useState(false);
  const [partnerBusy, setPartnerBusy] = useState(false);
  // Which partner's door is open in the "partner" view.
  const [partnerId, setPartnerId] = useState<string | null>(null);
  const [email, setEmail] = useState("");
  // Set when someone leaves the partner step to sign up with GoodDrops' own email
  // instead: the email they typed comes along and the field is focused.
  const [focusMainEmail, setFocusMainEmail] = useState(false);
  const [err, setErr] = useState("");
  // Inside Valora's own browser (no injected wallet: we pair over WalletConnect).
  // Read once; it can't change while the page is open.
  const [inValora] = useState(isValoraBrowser);
  // "Connect with Valora" in progress: opening Valora, then waiting for approval.
  const [valoraBusy, setValoraBusy] = useState(false);
  // Set when WalletConnect itself failed to start; only a reload can restart it.
  const [valoraNeedsReload, setValoraNeedsReload] = useState(false);
  // Connecting with Valora failed at least once this visit: email appears.
  const [valoraFailed, setValoraFailed] = useState(valoraHasFailed);
  const valoraLink = useValoraPairingLink();

  const magic = connectors.find((c) => c.id === "magic");
  // Partner doors whose connector exists (see lib/partner.ts).
  const partners: { p: PartnerConfig; c: Connector }[] = PARTNERS.flatMap((p) => {
    const c = connectors.find((x) => x.id === p.connectorId);
    return c ? [{ p, c }] : [];
  });
  const active = partners.find((x) => x.p.id === partnerId);
  const chosen = active?.p;
  const partner = active?.c;
  const emailOk = EMAIL_RE.test(email.trim());
  const busy = isPending || googleBusy || emailBusy || partnerBusy;

  // The sheet is open, so sign-in is likely: load Magic and preload its sign-in
  // frame now (Magic's documented preload()), so tapping email or Google is instant.
  // Partners: only the one this person used last (or just tapped), so nobody
  // downloads every partner's sign-in code to use ours.
  useEffect(() => {
    if (!open) return;
    (magic as unknown as Partial<LazyMagicExtras> | undefined)?.warm?.();
  }, [open, magic]);
  useEffect(() => {
    if (!open || !partner) return;
    (partner as unknown as Partial<LazyMagicExtras>).warm?.();
  }, [open, partner]);

  // Wallet connectors = everything except the Magic ones. EIP-6963 discovery adds
  // named wallets (id = rdns); prefer those and drop the generic `injected` fallback.
  const nonMagic = connectors.filter((c) => !isMagicConnector(c.id));
  const wc = nonMagic.find((c) => c.id === "walletConnect");
  // EIP-6963-discovered wallets carry rdns ids (io.metamask, …) — i.e. everything
  // that is neither our generic `injected` connector nor WalletConnect. These, plus
  // WalletConnect, are the STANDARD options and behave exactly as they did before —
  // no change for desktop-extension or plain-browser (non-Valora) users.
  const discovered = nonMagic.filter((c) => c.id !== "injected" && c.id !== "walletConnect");
  const injectedGeneric = nonMagic.find((c) => c.id === "injected");
  const hasInjectedProvider =
    typeof window !== "undefined" && typeof (window as { ethereum?: unknown }).ethereum !== "undefined";
  // Inside Valora the wallet is the only way in until connecting fails (lib/valoraFallback).
  const otherWaysIn = showOtherSignIns({ inValora, canConnectValora: !!wc, failed: valoraFailed });
  // Order the wallet sheet: Valora first, then MiniPay, then other wallets, with
  // WalletConnect last. Only reorders when those wallets are actually present, so a
  // user without Valora/MiniPay sees the same order as before.
  const walletRank = (c: Connector) => {
    const n = (c.name ?? "").toLowerCase();
    if (n.includes("valora")) return 0;
    if (n.includes("minipay") || n.includes("mini pay")) return 1;
    if (c.id === "walletConnect") return 9;
    return 5;
  };
  const walletConnectors: readonly Connector[] =
    [...discovered, ...(wc ? [wc] : [])].sort((a, b) => walletRank(a) - walletRank(b));

  // Valora / MiniPay expose a provider but (usually) NOT via EIP-6963, so they land
  // on the generic `injected` connector — which the old code dropped whenever
  // WalletConnect was configured, pushing those users onto the WalletConnect flow.
  // ONLY in that specific case (an injected wallet is present and no named wallet
  // was discovered) do we surface a one-tap native connect. Every other user hits
  // the unchanged path below.
  const injectedOnly: Connector | null =
    discovered.length === 0 && hasInjectedProvider && injectedGeneric ? injectedGeneric : null;

  useEffect(() => { if (open && isConnected) onClose(); }, [open, isConnected, onClose]);
  useEffect(() => {
    if (!open) {
      setView("main"); setPendingId(null); setErr("");
      setGoogleBusy(false); setEmailBusy(false); setPartnerBusy(false); setEmail(""); setPartnerId(null);
      setValoraBusy(false); clearValoraPairingLink();
      return;
    }
    track("sign_in_opened");
    // A returning partner user lands on their own door, not a menu. Not inside
    // Valora: there the sheet always starts with the Valora button.
    const last = inValora ? null : lastPartner();
    if (last) { setPartnerId(last.id); setView("partner"); }
  }, [open, inValora]);
  useEffect(() => { if (!isPending) setPendingId(null); }, [isPending]);
  const offerOtherWaysIn = useCallback(() => { rememberValoraFailed(); setValoraFailed(true); }, []);
  // Valora should open within a few seconds. If it hasn't, say so instead of
  // leaving a spinner: usually a weak connection on the way to WalletConnect.
  useEffect(() => {
    if (!valoraBusy || valoraLink) return;
    const t = setTimeout(() => {
      setValoraBusy(false);
      reset();
      offerOtherWaysIn();
      setErr("Valora didn't open. This network may not reach Valora's connection service. Try Wi-Fi, or sign in with email below.");
      track("valora_connect_failed", { reason: "timeout" });
      countValoraStep("failed_timeout");
    }, VALORA_OPEN_TIMEOUT_MS);
    return () => clearTimeout(t);
  }, [valoraBusy, valoraLink, reset, offerOtherWaysIn]);
  // Clear any stuck connect state each time the sheet opens. Without this, a wallet
  // attempt that didn't finish (e.g. the user came back from Valora without pairing)
  // leaves `isPending` true, which greys out the connect button on the next open.
  useEffect(() => { if (open) reset(); }, [open, reset]);

  if (!open) return null;

  // Connect with Valora, from inside Valora's browser. Unlike pick() the sheet
  // stays open: it says what's happening, offers an "Open Valora" button the
  // person can tap if the automatic jump is held back, and shows any error.
  // Before this the sheet closed at once and failures were silent ("nothing
  // happened"). Signing in closes it (the isConnected effect above).
  async function connectValora(c: Connector) {
    if (valoraNeedsReload) { window.location.reload(); return; }
    if (valoraBusy) return;
    // Busy first: the button disables at once (no double taps) and the open
    // timeout covers the check below too.
    setValoraBusy(true);
    setView("main");
    setErr("");
    clearValoraPairingLink();
    track("valora_connect_started");
    countValoraStep("started");
    // wagmi starts WalletConnect once per page load and keeps the result, so a
    // start that failed or stalled (a weak connection as the page opened) fails
    // every later tap too. Check first; if it's broken, only a reload restarts it.
    const ready = await Promise.race([
      (c as unknown as { getProvider: () => Promise<unknown> }).getProvider().then((p) => !!p, () => false),
      new Promise<boolean>((r) => setTimeout(() => r(false), VALORA_START_TIMEOUT_MS)),
    ]);
    if (!ready) {
      setValoraBusy(false);
      setValoraNeedsReload(true);
      offerOtherWaysIn();
      // Usually the network, not the person: some mobile carriers can't look up
      // WalletConnect's relay server (seen Dec 2026), while Wi-Fi works.
      setErr("Valora's connection service can't be reached on this network. Try Wi-Fi and tap Reload, or sign in with email below.");
      track("valora_connect_failed", { reason: "walletconnect_start" });
      countValoraStep("failed_walletconnect_start");
      return;
    }
    connect({ connector: c, chainId: celo.id }, {
      onSuccess: () => { track("sign_in_completed", { method: "wallet" }); countValoraStep("connected"); },
      onError: (e) => {
        setValoraBusy(false);
        clearValoraPairingLink();
        offerOtherWaysIn();
        const declined = (e as { name?: string }).name === "UserRejectedRequestError"
          || /reject|declin|denied|cancel/i.test(e.message ?? "");
        setErr(declined
          ? "You didn't approve it in Valora. Tap Connect with Valora to try again, or use email below."
          : /expired/i.test(e.message ?? "")
            ? "That took too long. Tap Connect with Valora to try again, or use email below."
            : "Valora couldn't connect. Tap Connect with Valora to try again, or use email below.");
        track("valora_connect_failed", { reason: declined ? "declined" : "error" });
        countValoraStep(declined ? "failed_declined" : "failed_error");
      },
    });
  }

  // Start over: drop the waiting state so the button can be tapped again. Someone
  // who had to do this was stuck, so email appears too.
  function cancelValora() {
    offerOtherWaysIn();
    setValoraBusy(false);
    clearValoraPairingLink();
    reset();
  }

  function pick(c: Connector) {
    if (inValora && c.id === "walletConnect") { void connectValora(c); return; }
    setPendingId(c.id);
    // Request Celo so external wallets are switched to the right chain on connect.
    connect({ connector: c, chainId: celo.id }, { onSuccess: () => track("sign_in_completed", { method: "wallet" }) });
    // Hand the screen over to the wallet's OWN UI — WalletConnect's QR / deep-link
    // modal (e.g. into Valora), or an injected wallet's prompt. Closing our sheet is
    // what makes the hand-off clean: otherwise it sits on top of the WalletConnect
    // modal and the flow looks stuck (the bug testers hit). If the user cancels,
    // they land back on the page and can tap "Connect a wallet" again.
    onClose();
  }

  // Email sign-in. We already have the address, so `showUI: true` makes Magic
  // render only its code-entry step. It resolves once the code is verified; then
  // we hand the live session to wagmi, whose isAuthorized() short-circuits on
  // isLoggedIn() and connects without showing anything further.
  async function loginWithEmail() {
    if (!magic || busy || !emailOk) return;
    setEmailBusy(true);
    setErr("");
    const sdk = await magicOf<MagicSdk>(magic);
    if (!sdk?.auth?.loginWithEmailOTP) {
      setEmailBusy(false);
      setErr("Email sign-in is unavailable right now. Please use Google.");
      return;
    }
    try {
      await sdk.auth.loginWithEmailOTP({ email: email.trim(), showUI: true });
      await connectAsync({ connector: magic, chainId: celo.id });
      track("sign_in_completed", { method: "email" });
      rememberLogin("gooddrops");
      onClose();
    } catch (e) {
      if (!isUserCancel(e)) {
        console.error("[auth] email sign-in failed", e);
        setErr("That didn't work. Check the code and try again.");
      }
    } finally {
      setEmailBusy(false);
    }
  }

  // Google sign-in. Uses the connector's OWN Magic instance (it always includes
  // OAuthExtension) so there's a single shared session.
  //
  // The redirectURI MUST be one fixed URL — Google matches redirect URIs exactly,
  // so sending window.location.href (which changes per page, and carries a
  // trailing slash) fails with redirect_uri_mismatch. We always return to
  // /auth/callback, which completes the login and sends the user back where they
  // started.
  async function loginWithGoogle() {
    if (!magic || busy) return;
    setGoogleBusy(true);
    setErr("");
    const sdk = await magicOf<MagicSdk>(magic);
    if (!sdk?.oauth2?.loginWithRedirect) {
      setGoogleBusy(false);
      setErr("Google sign-in is unavailable right now. Please use email.");
      return;
    }
    try {
      // Remember where they were so the callback can send them back.
      sessionStorage.setItem("gd:returnTo", window.location.pathname + window.location.search);
      rememberLogin("gooddrops");
      await sdk.oauth2.loginWithRedirect({
        provider: "google",
        redirectURI: `${window.location.origin}/auth/callback`,
      });
      // navigating away to Google…
    } catch {
      setGoogleBusy(false);
      setErr("Couldn't start Google sign-in. Please try again.");
    }
  }

  // Partner sign-in. Same shape as email sign-in, against the chosen partner's connector
  // own Magic instance — a different publishable key, so the OTP, the session and
  // the wallet all belong to the partner's app. The user gets the wallet they
  // already have there, verified status included; nothing is created or linked.
  async function loginWithPartner() {
    if (!partner || !chosen || busy || !emailOk) return;
    setPartnerBusy(true);
    setErr("");
    countPartnerStep(chosen.id, "started");
    const sdk = await magicOf<MagicSdk>(partner);
    if (!sdk?.auth?.loginWithEmailOTP) {
      countPartnerStep(chosen.id, "failed");
      setPartnerBusy(false);
      setErr(`${chosen.name} sign-in is unavailable right now. Please use Google or email.`);
      return;
    }
    try {
      await sdk.auth.loginWithEmailOTP({ email: email.trim(), showUI: true });
      await connectAsync({ connector: partner, chainId: celo.id });
      track("sign_in_completed", { method: "partner" });
      countPartnerStep(chosen.id, "signed_in");
      rememberLogin(`partner:${chosen.id}`);
      onClose();
    } catch (e) {
      const cancelled = isUserCancel(e);
      countPartnerStep(chosen.id, cancelled ? "cancelled" : "failed");
      if (!cancelled) {
        console.error("[auth] partner sign-in failed", e);
        setErr("That didn't work. Check the code and try again.");
      }
    } finally {
      setPartnerBusy(false);
    }
  }

  function openPartner(id: string) {
    countPartnerStep(id, "tapped");
    setErr("");
    setPartnerId(id);
    setView("partner");
  }

  // Valora's in-app browser injects no provider, so we pair over WalletConnect and
  // deep-link into it — the label says so plainly rather than "Connect a wallet".
  const walletLabel = inValora ? "Connect with Valora" : "Connect a wallet";

  function openWallets() {
    if (walletConnectors.length === 0) {
      setErr("No wallet found in this browser. Open GoodDrops inside your wallet app (MiniPay, MetaMask), or just use Google or email above — it creates a wallet for you automatically.");
      return;
    }
    if (walletConnectors.length === 1) pick(walletConnectors[0]);
    else setView("wallets");
  }

  return (
    <AuthSheet
      title={
        view === "wallets" ? "Choose a wallet"
        : view === "partner" && chosen ? `${chosen.name} sign-in`
        : "Sign in to GoodDrops"
      }
      onBack={view !== "main" ? () => { setView("main"); setErr(""); setPartnerId(null); } : undefined}
      onClose={onClose}
      dismissible={!busy}
    >
      {view === "wallets" ? (
        <WalletSelectModal
          connectors={walletConnectors}
          pendingId={pendingId}
          busy={busy}
          onPick={pick}
        />
      ) : view === "partner" && chosen && partner ? (
        <>
          <p className="px-5 mt-1.5 text-sm/[145%] text-nav-muted">
            Only for people who already {chosen.verb} {chosen.name}. Enter the email you signed
            up with and you&rsquo;ll use the same wallet here, with everything already in it.
          </p>

          {err && <ErrorNote>{err}</ErrorNote>}

          <form
            onSubmit={(e) => { e.preventDefault(); loginWithPartner(); }}
            className="px-5 pt-4 space-y-2"
          >
            <EmailField
              placeholder={`Your ${chosen.name} email`}
              value={email}
              onChange={(v) => { setEmail(v); if (err) setErr(""); }}
              disabled={busy}
              autoFocus
            />
            <button
              type="submit"
              disabled={busy || !emailOk}
              className={`${PRIMARY} ${emailOk && !busy ? "bg-nav-active cursor-pointer" : "bg-[#1B1B1B66] cursor-not-allowed"}`}
            >
              {partnerBusy && <Loader2 className="w-4 h-4 animate-spin" />}
              {partnerBusy ? "Check your email…" : `Continue with ${chosen.name}`}
            </button>
          </form>

          <p className="px-5 pt-3 text-xs/[150%] text-nav-muted">
            We&rsquo;ll email you a one-time code from {chosen.name}. It&rsquo;s your existing
            account, used here. Nothing is linked.
          </p>

          {/* New people belong in a GoodDrops account, not a fresh partner one: an
              unknown email here would quietly create a {chosen.name} account. */}
          <div className="px-5 pt-4">
            <button
              type="button"
              onClick={() => { setErr(""); setFocusMainEmail(true); setView("main"); setPartnerId(null); }}
              disabled={busy}
              className="w-full h-11 rounded-full border border-line bg-white text-sm/none text-heading cursor-pointer
                motion-safe:transition-colors hover:bg-surface disabled:opacity-50"
            >
              New here? Sign up with your email instead
            </button>
          </div>
        </>
      ) : (
        <>
          <p className="px-5 mt-1.5 text-sm/[145%] text-nav-muted">
            Hide and hunt real G$ anywhere in the world.
          </p>

          {err && <ErrorNote>{err}</ErrorNote>}

          {inValora ? (
            /* Inside Valora: Valora first and largest. Google is left out because
               Google refuses to sign in inside an app's built-in browser
               ("disallowed_useragent"), so the button could only ever fail here. */
            <div className="px-5 pt-4">
              {valoraBusy && valoraLink ? (
                <div className="rounded-2xl bg-surface p-4" role="status" aria-live="polite">
                  <p className="flex items-center gap-2 text-[15px]/[130%] text-heading">
                    <Loader2 className="w-4 h-4 shrink-0 animate-spin text-brand" />
                    Approve GoodDrops in Valora
                  </p>
                  <p className="mt-1.5 text-xs/[150%] text-nav-muted">
                    Valora asks you to connect. Approve it there and you&rsquo;ll be signed in here.
                    Nothing happening? Tap Start over for another way in.
                  </p>
                  <div className="mt-3 flex gap-2">
                    <a href={valoraLink} className={`${PRIMARY} flex-1 bg-brand hover:opacity-90`}>
                      Open Valora
                    </a>
                    <button
                      type="button"
                      onClick={cancelValora}
                      className="h-12 shrink-0 px-4 rounded-full border border-line bg-white text-sm/none text-heading cursor-pointer
                        motion-safe:transition-colors hover:bg-surface"
                    >
                      Start over
                    </button>
                  </div>
                </div>
              ) : (
                <>
                  <button
                    type="button"
                    onClick={openWallets}
                    disabled={valoraBusy || (busy && !valoraNeedsReload)}
                    aria-busy={valoraBusy}
                    className={`${PRIMARY} bg-brand ${valoraBusy ? "cursor-wait" : "cursor-pointer hover:opacity-90"} disabled:opacity-60`}
                  >
                    {valoraBusy && <Loader2 className="w-4 h-4 animate-spin" />}
                    {valoraBusy ? "Opening Valora…" : valoraNeedsReload ? "Reload and try again" : "Connect with Valora"}
                  </button>
                  <p className="mt-2 text-xs/[140%] text-nav-muted text-center">
                    Use the wallet you already have in Valora.
                  </p>
                </>
              )}
            </div>
          ) : (
            /* Google: the main path everywhere else (no code email, so no spam-folder risk). */
            <div className="px-5 pt-4">
              <OptionRow
                label="Continue with Google"
                iconSrc="/google-logo.svg"
                onClick={loginWithGoogle}
                disabled={busy || !magic}
                busy={googleBusy}
              />
            </div>
          )}

          {otherWaysIn && (
            <>
              <OrDivider label={inValora ? "or use email" : "or"} />

              {/* Email: collected here, so Magic only shows its code screen */}
              <form
                onSubmit={(e) => { e.preventDefault(); loginWithEmail(); }}
                className="px-5 space-y-2"
              >
                <EmailField
                  placeholder="Your email address"
                  value={email}
                  onChange={(v) => { setEmail(v); if (err) setErr(""); }}
                  disabled={busy}
                  autoFocus={focusMainEmail}
                />
                <button
                  type="submit"
                  disabled={busy || !emailOk || !magic}
                  className={`${PRIMARY} ${emailOk && !busy && magic ? "bg-nav-active cursor-pointer" : "bg-[#1B1B1B66] cursor-not-allowed"}`}
                >
                  {emailBusy && <Loader2 className="w-4 h-4 animate-spin" />}
                  {emailBusy ? "Check your email…" : "Continue with email"}
                </button>
              </form>

              {/* The rest: partner doors and, outside Valora, wallets. Inside Valora
                  the wallet is the Valora button above. */}
              {(partners.length > 0 || !inValora) && (
                <>
                  <div className="h-px bg-line mx-5 my-4" />
                  <div className="px-5 space-y-2">
                    {partners.length === 1 ? (
                      <OptionRow
                        label={`Continue with ${partners[0].p.name}`}
                        hint={`If you already ${partners[0].p.verb} ${partners[0].p.name}`}
                        iconSrc={partners[0].p.logo || undefined}
                        iconFallback={<Link2 className="w-4 h-4 text-heading" />}
                        onClick={() => openPartner(partners[0].p.id)}
                        disabled={busy}
                      />
                    ) : partners.length > 1 && (
                      <div role="group" aria-labelledby="partner-doors" className="pb-1">
                        <p id="partner-doors" className="pb-2 text-xs/[140%] text-nav-muted">
                          Already have an account with one of these?
                        </p>
                        <div className={`grid gap-2 ${partners.length % 3 === 0 ? "grid-cols-3" : "grid-cols-2"}`}>
                          {partners.map(({ p }) => (
                            <PartnerTile key={p.id} partner={p} stacked={partners.length % 3 === 0} onClick={() => openPartner(p.id)} disabled={busy} />
                          ))}
                        </div>
                      </div>
                    )}
                    {inValora ? null : injectedOnly ? (
                      /* MiniPay / MetaMask in-app browser: one-tap native connect, plus a
                         WalletConnect fallback link. ONLY when an injected wallet is
                         present with no named wallet discovered. */
                      <>
                        <OptionRow
                          label={`Connect ${injectedWalletName()}`}
                          iconSrc="/wallet-logo.svg"
                          onClick={() => pick(injectedOnly)}
                          disabled={busy}
                          busy={pendingId === injectedOnly.id}
                        />
                        {wc && (
                          <button
                            type="button"
                            onClick={() => pick(wc)}
                            disabled={busy}
                            className="w-full pt-1 text-xs/none text-nav-muted underline underline-offset-4 cursor-pointer disabled:cursor-wait disabled:opacity-50 motion-safe:transition-colors hover:text-heading"
                          >
                            Use a different wallet (WalletConnect)
                          </button>
                        )}
                      </>
                    ) : (
                      /* Desktop extensions (chooser), plain browser (WalletConnect), or
                         nothing (guidance). */
                      <OptionRow
                        label={walletLabel}
                        iconSrc="/wallet-logo.svg"
                        onClick={openWallets}
                        disabled={busy}
                      />
                    )}
                  </div>
                </>
              )}

              <p className="px-5 pt-4 text-xs/[150%] text-nav-muted">
                {inValora ? "Email" : "Google or email"} creates a secure wallet for you automatically. No
                seed phrase needed.
              </p>
            </>
          )}
        </>
      )}
    </AuthSheet>
  );
}

/** A compact partner door: two to a row, or three to a row with the logo over the name. */
function PartnerTile({ partner, stacked, onClick, disabled }: { partner: PartnerConfig; stacked: boolean; onClick: () => void; disabled: boolean }) {
  return (
    <button
      type="button"
      onClick={onClick}
      disabled={disabled}
      aria-label={`Continue with ${partner.name}`}
      className={`group min-w-0 border border-line motion-safe:transition-[background-color,border-color] hover:bg-surface hover:border-nav-controls
        ${stacked
          ? "h-[76px] rounded-2xl flex flex-col items-center justify-center gap-1.5 px-1.5"
          : "h-12 rounded-full flex items-center gap-2 pl-1.5 pr-2.5 min-[380px]:gap-2.5 min-[380px]:pr-3"}
        ${disabled ? "opacity-50 cursor-not-allowed" : "cursor-pointer"}`}
    >
      <span className="w-8 h-8 min-[380px]:w-9 min-[380px]:h-9 shrink-0 rounded-full overflow-hidden flex items-center justify-center bg-surface motion-safe:transition-transform motion-safe:duration-200 group-hover:motion-safe:scale-105">
        {partner.logo
          // eslint-disable-next-line @next/next/no-img-element
          ? <img src={partner.logo} alt="" width={36} height={36} className="w-full h-full object-cover" />
          : <Link2 className="w-4 h-4 text-heading" />}
      </span>
      <span className={`min-w-0 max-w-full truncate text-heading ${stacked ? "text-[13px]/none min-[380px]:text-sm/none" : "text-sm/none min-[380px]:text-[15px]/none"}`}>{partner.name}</span>
    </button>
  );
}

function ErrorNote({ children }: { children: React.ReactNode }) {
  return (
    <p role="alert" className="mx-5 mt-3 rounded-2xl bg-[#FFF1F1] px-4 py-2.5 text-sm/[145%] text-[#C81E1E]">
      {children}
    </p>
  );
}

function OrDivider({ label }: { label: string }) {
  return (
    <div className="flex items-center gap-3 px-5 my-4 text-xs/none text-nav-muted" aria-hidden="true">
      <span className="h-px flex-1 bg-line" />
      {label}
      <span className="h-px flex-1 bg-line" />
    </div>
  );
}

function EmailField({ placeholder, value, onChange, disabled, autoFocus }: {
  placeholder: string; value: string; onChange: (v: string) => void; disabled: boolean; autoFocus?: boolean;
}) {
  return (
    <div className="relative">
      <Mail className="absolute left-4 top-1/2 -translate-y-1/2 z-10 w-4 h-4 text-black pointer-events-none" />
      <input
        type="email"
        inputMode="email"
        autoComplete="email"
        aria-label={placeholder}
        placeholder={placeholder}
        value={value}
        onChange={(e) => onChange(e.target.value)}
        disabled={disabled}
        autoFocus={autoFocus}
        className={FIELD}
      />
    </div>
  );
}

export default AuthModal;
