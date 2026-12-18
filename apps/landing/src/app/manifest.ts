import type { MetadataRoute } from "next";
import { site } from "@/config/site";

// The icons come from scripts/icons.ts
export default function manifest(): MetadataRoute.Manifest {
  const icon = (name: string, size: number, purpose?: "maskable" | "monochrome") =>
    ({ src: `/icons/${name}-${size}.png`, sizes: `${size}x${size}`, type: "image/png", ...(purpose && { purpose }) }) as const;
  return {
    id: "/",
    name: site.name,
    short_name: site.name,
    description: site.description,
    lang: "en",
    dir: "ltr",
    start_url: "/",
    scope: "/",
    display: "minimal-ui",
    background_color: site.themeColor,
    theme_color: site.themeColor,
    categories: ["productivity", "developer tools", "utilities"],
    icons: [
      icon("icon", 192), icon("icon", 512),
      icon("maskable", 192, "maskable"), icon("maskable", 512, "maskable"),
      { src: "/icon.svg", sizes: "any", type: "image/svg+xml" },
    ],
  };
}
