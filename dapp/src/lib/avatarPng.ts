import sharp from "sharp";

// Server only (sharp is native). Flatten an avatar's layers into one PNG. Link previews need
// this: the preview renderer (next/og) can't read WebP, which every avatar
// layer is. Layers are fetched from this deployment, so nothing extra has to
// be bundled with the function.

export async function avatarPng(urls: string[], fill: string, size: number, origin: string): Promise<Buffer> {
  const layers = await Promise.all(urls.map(async (u) => {
    const res = await fetch(`${origin}${u}`, { cache: "force-cache" });
    if (!res.ok) throw new Error(`avatar layer ${u}: ${res.status}`);
    return sharp(Buffer.from(await res.arrayBuffer())).resize(size, size).png().toBuffer();
  }));
  return sharp({ create: { width: size, height: size, channels: 4, background: fill } })
    .composite(layers.map((input) => ({ input })))
    .png()
    .toBuffer();
}
