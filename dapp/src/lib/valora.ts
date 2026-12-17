// Valora (Celo mobile wallet) helpers. Valora's Discover in-app browser does NOT
// inject an EIP-1193 provider, so we can't connect to it directly like MiniPay/
// MetaMask. Instead we connect over WalletConnect and deep-link the pairing URI
// straight into Valora — skipping WalletConnect's generic wallet list entirely.

// Valora's WalletConnect deep link: `<scheme>://wallet/wc?uri=<encoded pairing uri>`.
// Valora's in-app browser catches exactly this prefix (wallet-stack
// WebViewScreen.handleLoadRequest -> isWalletConnectDeepLink, APP_DEEPLINK_PREFIX
// with scheme "celo") and opens its connect screen. Checked Dec 2026.
export const VALORA_WC_DEEPLINK = "celo://wallet/wc?uri=";

/** The link that opens Valora's connect screen for a WalletConnect pairing URI. */
export function valoraPairingLink(wcUri: string): string {
  return VALORA_WC_DEEPLINK + encodeURIComponent(wcUri);
}

// True when the page is running inside an in-app WebView — which, for a Celo G$
// dapp, is overwhelmingly Valora's Discover browser.
//
// Valora does NOT tag its user-agent (it's a bare iOS WKWebView UA, e.g.
// "...AppleWebKit/605.1.15 (KHTML, like Gecko) Mobile/15E148" — note: no "Safari"
// and no "Version/" token, unlike real mobile Safari). So we can't match "Valora"
// directly; instead we detect the WebView signature: on iOS a WKWebView omits the
// "Safari" token real Safari always includes; on Android a WebView carries ";wv)".
//
// A home-screen app on iPhone and browsers built on Android's WebView (Phoenix,
// Opera Mini, the Google app) share that signature, so it isn't enough alone.
// Valora's own user-agent is the bare WebView one with nothing added (its source
// sets no userAgent or applicationName, checked Dec 2026); those browsers add
// their name at the end. So the user-agent must END where the bare one does.
//
// Three things rule Valora out:
// - GoodDrops opened from the iPhone home screen (navigator.standalone).
// - an injected wallet (window.ethereum). Valora never injects one (checked against
//   its wallet-stack source, Nov 2026), so this is MiniPay / MetaMask / Opera etc.,
//   which connect directly and must keep WalletConnect's normal wallet list.
// - a social app's own browser (Instagram, Facebook, TikTok, X, Telegram, Snapchat,
//   LinkedIn, LINE). Those tag their user-agent, and people arriving from campaign
//   links there may not have Valora at all, so they get the normal wallet list too.
// Ordinary desktop / mobile-browser users never match. An app we don't know with a
// bare WebView still can; email appears there once connecting fails (valoraFallback).
const SOCIAL_IN_APP = /Instagram|FBAN|FBAV|FB_IAB|FBIOS|Messenger|TikTok|musical_ly|BytedanceWebview|Twitter|Telegram|Snapchat|LinkedInApp|\bLine\//i;

export function isValoraBrowser(): boolean {
  if (typeof navigator === "undefined" || typeof window === "undefined") return false;
  if ((window as unknown as { ethereum?: unknown }).ethereum) return false;
  const ua = navigator.userAgent;
  if (SOCIAL_IN_APP.test(ua)) return false;
  if ((navigator as Navigator & { standalone?: boolean }).standalone === true) return false;
  const iosWebView = /\((iPhone|iPod|iPad)/.test(ua) && /\(KHTML, like Gecko\) Mobile\/\w+\s*$/.test(ua);
  const androidWebView = /;\s*wv\)/.test(ua) && /Version\/[\d.]+ Chrome\/[\d.]+ (Mobile )?Safari\/[\d.]+\s*$/.test(ua);
  return iosWebView || androidWebView;
}

/**
 * Is this connection paired with Valora over WalletConnect? The wallet names its
 * own app, so unlike isValoraBrowser this is certain, and it works in any browser.
 */
export async function pairedWithValora(connector: { id: string; getProvider: () => Promise<unknown> } | undefined): Promise<boolean> {
  if (connector?.id !== "walletConnect") return false;
  try {
    const p = (await connector.getProvider()) as { session?: { peer?: { metadata?: { name?: string } } } } | undefined;
    return /valora/i.test(p?.session?.peer?.metadata?.name ?? "");
  } catch {
    return false;
  }
}
