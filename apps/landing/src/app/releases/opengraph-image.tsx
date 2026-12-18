import { ogAlt, ogImage, ogSize, ogType } from "@/features/seo/og";

export const alt = ogAlt;
export const size = ogSize;
export const contentType = ogType;

export default function Image() {
  return ogImage("Every version of Flux, and what it brought.", "Releases");
}
