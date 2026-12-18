import type { MetadataRoute } from "next";
import { site } from "@/config/site";
import { listReleases } from "@/features/releases/source";

export default async function sitemap(): Promise<MetadataRoute.Sitemap> {
  const releases = await listReleases();
  const latest = releases[0]!.date;
  return [
    { url: site.url, lastModified: latest, priority: 1 },
    { url: `${site.url}/download`, lastModified: latest, priority: 0.9 },
    { url: `${site.url}/releases`, lastModified: latest, priority: 0.7 },
    ...releases.map((r) => ({ url: `${site.url}/releases/${r.version}`, lastModified: r.date, priority: 0.5 })),
  ];
}
