import { cardImage } from "@/lib/wrapped/image";

export const runtime = "nodejs"; // sharp flattens the avatar (see lib/avatarPng)

// GET /wrapped/0x…/card-image?card=found → 1200x630 PNG, the link preview on X.
export async function GET(req: Request, { params }: { params: Promise<{ address: string }> }) {
  const { address } = await params;
  return cardImage(address, new URL(req.url).searchParams.get("card"));
}
