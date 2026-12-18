// The installers of each version, from the GitHub releases API (the notes come from the repo; only the files live there).
import { cacheLife, cacheTag } from "next/cache";
import { site } from "@/config/site";
import { listVersions } from "@/features/releases/source";
import { classify, type Installer } from "./assets.ts";

interface ApiRelease {
  tag_name: string;
  draft: boolean;
  html_url: string;
  assets: { name: string; browser_download_url: string; size: number }[];
}

/** Installers by version ("3.0.0"). A version missing here has no published files yet (or never had them). */
export async function getInstallers(): Promise<Record<string, Installer[]>> {
  "use cache";
  cacheTag("releases");
  const res = await fetch(`https://api.github.com/repos/${site.repo}/releases?per_page=100`, {
    headers: {
      Accept: "application/vnd.github+json",
      "X-GitHub-Api-Version": "2022-11-28",
      // Optional: without it GitHub allows 60 requests an hour per IP, plenty with this cache, but shared on build machines
      ...(process.env.GITHUB_TOKEN && { Authorization: `Bearer ${process.env.GITHUB_TOKEN}` }),
    },
  }).catch((e) => (console.error("[releases] GitHub", e), null));
  if (res && !res.ok) console.error("[releases] GitHub answered", res.status);
  if (!res?.ok) {
    cacheLife("minutes"); // GitHub is down or rate-limited: the pages link to GitHub meanwhile, and retry soon
    return {};
  }
  const out: Record<string, Installer[]> = {};
  for (const r of (await res.json()) as ApiRelease[]) {
    if (r.draft) continue;
    const files = r.assets.map(classify).filter((i) => i !== null);
    if (files.length) out[r.tag_name.replace(/^v/, "")] = files;
  }
  // The release commit lands (and this site rebuilds) before CI finishes the installers: check again in minutes
  const [latest] = await listVersions();
  if (latest && !out[latest]) cacheLife("minutes");
  else cacheLife("hours");
  return out;
}

/** Where the files of a version are on GitHub */
export const releaseUrl = (version: string) => `${site.github}/releases/tag/v${version}`;
