import { storyImage } from "@/lib/wrapped/image";

export const runtime = "nodejs"; // sharp flattens the avatar (see lib/avatarPng)

// GET /wrapped/0x…/story-image[?card=found] → 1080x1920 PNG, for saving and phone share sheets.
export async function GET(req: Request, { params }: { params: Promise<{ address: string }> }) {
  const { address } = await params;
  return storyImage(address, new URL(req.url).searchParams.get("card"));
}
