import { afterEach, describe, expect, it, vi } from "vitest";
import { isValoraBrowser, valoraPairingLink, VALORA_WC_DEEPLINK } from "./valora";
import { pushNeedsHomeScreen } from "@/hooks/usePushSubscription";

// User agents as each browser actually sends them.
const UA = {
  valoraIos: "Mozilla/5.0 (iPhone; CPU iPhone OS 18_1 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Mobile/15E148",
  valoraAndroid: "Mozilla/5.0 (Linux; Android 14; SM-A145F Build/UP1A.231005.007; wv) AppleWebKit/537.36 (KHTML, like Gecko) Version/4.0 Chrome/131.0.6778.135 Mobile Safari/537.36",
  safariIos: "Mozilla/5.0 (iPhone; CPU iPhone OS 18_1 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.1 Mobile/15E148 Safari/604.1",
  chromeIos: "Mozilla/5.0 (iPhone; CPU iPhone OS 18_1 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) CriOS/131.0.6778.73 Mobile/15E148 Safari/604.1",
  chromeAndroid: "Mozilla/5.0 (Linux; Android 14; SM-A145F) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Mobile Safari/537.36",
  desktop: "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36",
  instagramIos: "Mozilla/5.0 (iPhone; CPU iPhone OS 18_1 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Mobile/15E148 Instagram 357.0.0.25.101",
  telegramAndroid: "Mozilla/5.0 (Linux; Android 14; wv) AppleWebKit/537.36 (KHTML, like Gecko) Version/4.0 Chrome/131.0.0.0 Mobile Safari/537.36 Telegram-Android/11.4.2",
};

// Browsers people use every day that are built on the same WebView as Valora's.
const WEBVIEW_BROWSERS = {
  phoenix: `${UA.valoraAndroid} PHX/15.2`,
  operaMini: `${UA.valoraAndroid} OPR/81.0.2254.72134`,
  googleAndroid: `${UA.valoraAndroid} GSA/15.48.36.29.arm64`,
  unknownIosApp: `${UA.valoraIos} SomeApp/1.2`,
};

function browser(ua: string, ethereum?: unknown, standalone?: boolean) {
  vi.stubGlobal("navigator", { userAgent: ua, standalone });
  vi.stubGlobal("window", ethereum ? { ethereum } : {});
}

afterEach(() => { vi.unstubAllGlobals(); });

describe("isValoraBrowser", () => {
  it("is true in Valora's in-app browser on iPhone and Android", () => {
    browser(UA.valoraIos); expect(isValoraBrowser()).toBe(true);
    browser(UA.valoraAndroid); expect(isValoraBrowser()).toBe(true);
  });
  it("is false in ordinary browsers, so their sign-in sheet is unchanged", () => {
    for (const ua of [UA.safariIos, UA.chromeIos, UA.chromeAndroid, UA.desktop]) {
      browser(ua); expect(isValoraBrowser()).toBe(false);
    }
  });
  it("is false in social apps' browsers and in wallets that inject a provider (MiniPay, MetaMask)", () => {
    browser(UA.instagramIos); expect(isValoraBrowser()).toBe(false);
    browser(UA.telegramAndroid); expect(isValoraBrowser()).toBe(false);
    browser(UA.valoraAndroid, { isMiniPay: true }); expect(isValoraBrowser()).toBe(false);
  });
  it("is false in browsers built on Android's WebView, which name themselves", () => {
    for (const ua of Object.values(WEBVIEW_BROWSERS)) {
      browser(ua); expect(isValoraBrowser()).toBe(false);
    }
  });
  it("is false when GoodDrops is opened from the iPhone home screen", () => {
    browser(UA.valoraIos, undefined, true); expect(isValoraBrowser()).toBe(false);
    browser(UA.valoraIos, undefined, false); expect(isValoraBrowser()).toBe(true);
  });
  it("is false on the server", () => {
    vi.stubGlobal("navigator", undefined);
    expect(isValoraBrowser()).toBe(false);
  });
});

describe("valoraPairingLink", () => {
  it("builds the exact link Valora's browser catches, with the pairing URI encoded", () => {
    const uri = "wc:abc@2?relay-protocol=irn&symKey=k1&expiryTimestamp=1";
    const link = valoraPairingLink(uri);
    expect(link.startsWith("celo://wallet/wc?uri=")).toBe(true);
    expect(link).toBe(VALORA_WC_DEEPLINK + "wc%3Aabc%402%3Frelay-protocol%3Dirn%26symKey%3Dk1%26expiryTimestamp%3D1");
    expect(decodeURIComponent(link.slice(VALORA_WC_DEEPLINK.length))).toBe(uri);
  });
});

describe("pushNeedsHomeScreen", () => {
  it("suggests the Home Screen only in real iPhone browsers", () => {
    browser(UA.safariIos); expect(pushNeedsHomeScreen()).toBe(true);
    browser(UA.chromeIos); expect(pushNeedsHomeScreen()).toBe(true);
  });
  it("says nothing inside Valora, on Android or on desktop", () => {
    for (const ua of [UA.valoraIos, UA.valoraAndroid, UA.chromeAndroid, UA.desktop]) {
      browser(ua); expect(pushNeedsHomeScreen()).toBe(false);
    }
  });
});
