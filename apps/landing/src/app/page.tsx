import "@/features/home/home.css";
import { site } from "@/config/site";
import { getInstallers } from "@/features/download/github";
import { Features } from "@/features/home/features";
import { Hero } from "@/features/home/hero/hero";
import { Closing, Latest, Principles } from "@/features/home/sections";
import { listReleases } from "@/features/releases/source";
import { JsonLd } from "@/features/seo/json-ld";
import { pageMetadata, siteJsonLd } from "@/features/seo/metadata";
import { PageShell } from "@/features/shell/page-shell";

export const metadata = pageMetadata({ path: "/", title: `${site.name} · ${site.tagline}`, absoluteTitle: true });

export default async function Home() {
  const [[latest], all] = await Promise.all([listReleases(), getInstallers()]);
  const installers = all[latest!.version] ?? [];
  return (
    <PageShell>
      <JsonLd data={siteJsonLd(latest!)} />
      <Hero latest={latest!} installers={installers} />
      <Features />
      <Principles />
      <Latest release={latest!} />
      <Closing release={latest!} installers={installers} />
    </PageShell>
  );
}
