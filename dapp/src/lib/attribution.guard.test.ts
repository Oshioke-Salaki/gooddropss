// A send path that forgets the tag fails silently: the transaction works and
// simply isn't counted. So the raw send tools may only be used in the files that
// add it. If this fails, use useSponsoredWrite / useTaggedWrite in the browser or
// celoWallet on the server.
import { describe, it, expect } from "vitest";
import fs from "node:fs";
import path from "node:path";

const SRC = path.resolve(__dirname, "..");
const ALLOWED: Record<string, string[]> = {
  "useWriteContract": ["lib/useTaggedWrite.ts"],
  "useSendTransaction": [],
  "useSendCalls": [],
  "createWalletClient": ["lib/celoWallet.ts"],
  "sendCalls": ["lib/useSponsoredWrite.ts"],
  "new ClaimSDK": ["lib/goodSdk.ts"],
  "eth_sendTransaction": [],
  "sendRawTransaction": [],
};

function files(dir: string): string[] {
  return fs.readdirSync(dir, { withFileTypes: true }).flatMap((e) => {
    const p = path.join(dir, e.name);
    if (e.isDirectory()) return files(p);
    return /\.tsx?$/.test(e.name) && !/\.test\.tsx?$/.test(e.name) ? [p] : [];
  });
}
// Comments may mention these names.
const code = (f: string) => fs.readFileSync(f, "utf8").replace(/\/\*[\s\S]*?\*\//g, "").replace(/^\s*\/\/.*$/gm, "");

describe("no untagged send path", () => {
  const all = files(SRC).map((f) => ({ name: path.relative(SRC, f).split(path.sep).join("/"), text: code(f) }));

  it.each(Object.entries(ALLOWED))("%s is only used where the tag is added", (tool, allowed) => {
    const used = all.filter((f) => new RegExp(`\\b${tool}\\b`).test(f.text)).map((f) => f.name).sort();
    expect(used).toEqual(allowed);
  });
});
