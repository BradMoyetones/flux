import { listReleases } from "@/features/releases/source";
import { ogAlt, ogImage, ogSize, ogType } from "@/features/seo/og";

export const alt = ogAlt;
export const size = ogSize;
export const contentType = ogType;

export default async function Image() {
  const [latest] = await listReleases();
  return ogImage("Download Flux for Windows, macOS and Linux.", `Latest: ${latest!.tag}`);
}
