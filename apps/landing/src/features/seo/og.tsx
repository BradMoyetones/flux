// The share card (WhatsApp, LinkedIn, X…), with the layout of the Crater Core cards. Every route has its opengraph-image.tsx;
// they are drawn at build time (all routes are static).
import { readFile } from "node:fs/promises";
import { join } from "node:path";
import { ImageResponse } from "next/og";
import { site } from "@/config/site";
import { FluxMark } from "@/features/shell/logo";

export const ogSize = { width: 1200, height: 630 };
export const ogType = "image/png";
export const ogAlt = `${site.name} · ${site.tagline}`;

const INK = "#0a0a0a";

/** `kicker`: the small line above the title, such as the version and its date */
export async function ogImage(title: string, kicker = "Free desktop app for Windows, macOS and Linux") {
  const font = (name: string) => readFile(join(process.cwd(), "src/fonts/og", `${name}.ttf`));
  const [regular, bold, mono] = await Promise.all([font("Geist-Regular"), font("Geist-Bold"), font("GeistMono-Regular")]);
  return new ImageResponse(
    (
      <div style={{ display: "flex", width: "100%", height: "100%", padding: 72, background: "#fff", color: INK, fontFamily: "Geist" }}>
        <div style={{ display: "flex", flexDirection: "column", justifyContent: "space-between", width: 660 }}>
          <div style={{ display: "flex", alignItems: "center", gap: 16, fontSize: 40, fontWeight: 700, letterSpacing: -1.5 }}>
            <FluxMark size={52} />
            {site.name}
          </div>
          <div style={{ display: "flex", flexDirection: "column", gap: 20 }}>
            <div style={{ display: "flex", fontFamily: "Geist Mono", fontSize: 24, color: "#6e6e6e" }}>{kicker}</div>
            <div style={{ display: "flex", fontSize: 76, fontWeight: 700, letterSpacing: -3.4, lineHeight: 1.02 }}>{title}</div>
          </div>
          <div style={{ display: "flex", fontSize: 26, color: "#6e6e6e" }}>{new URL(site.url).host}</div>
        </div>
        <div style={{ display: "flex", marginLeft: "auto", width: 360, height: 486, alignItems: "center", justifyContent: "center", borderRadius: 64, background: INK }}>
          <FluxMark size={240} />
        </div>
      </div>
    ),
    {
      ...ogSize,
      fonts: [
        { name: "Geist", data: regular, weight: 400 },
        { name: "Geist", data: bold, weight: 700 },
        { name: "Geist Mono", data: mono, weight: 400 },
      ],
    },
  );
}
