// The single source of truth for the site (metadata, robots, sitemap, manifest, JSON-LD and the GitHub links).

const REPO = "BradMoyetones/flux";

export const site = {
  name: "Flux",
  tagline: "Automations that run on your desktop.",
  description:
    "Flux is a free, open-source desktop app for building automations with nodes: call APIs, send WhatsApp messages and run workflows on a schedule, all on your own computer.",
  /** Public URL without a trailing slash; in production it comes from NEXT_PUBLIC_SITE_URL */
  url: (process.env.NEXT_PUBLIC_SITE_URL ?? "https://flux.itsbrad.dev").replace(/\/$/, ""),
  author: { name: "Brad Moyetones", url: "https://itsbrad.dev" },
  repo: REPO,
  github: `https://github.com/${REPO}`,
  license: "GPL-3.0",
  themeColor: "#ffffff",
} as const;

/** Main menu: header, mobile menu and footer */
export const NAV = [
  { label: "Features", href: "/#features" },
  { label: "Download", href: "/download" },
  { label: "Releases", href: "/releases" },
] as const;
