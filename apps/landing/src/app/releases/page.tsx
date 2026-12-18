import "@/features/releases/changelog.css";
import { ArrowRight } from "lucide-react";
import Link from "next/link";
import { longDate } from "@/features/docs/dates";
import { TocAside, TocPopover, TocProvider } from "@/features/docs/toc";
import { Highlights } from "@/features/releases/parts";
import { listReleases } from "@/features/releases/source";
import { JsonLd } from "@/features/seo/json-ld";
import { pageJsonLd, pageMetadata } from "@/features/seo/metadata";
import { DocShell } from "@/features/shell/doc-shell";

const PAGE = { path: "/releases", title: "Releases", description: "Every version of Flux: what it brings, what changed and what was fixed, with its installers." };

export const metadata = pageMetadata(PAGE);

export default async function ReleasesPage() {
  const releases = await listReleases();
  // The contents on the right are the versions
  const toc = releases.map((r) => ({ depth: 2, id: r.version, title: `${r.version} · ${r.title}` }));
  return (
    <DocShell>
      <JsonLd data={pageJsonLd({ ...PAGE, type: "CollectionPage" })} />
      <TocProvider items={toc}>
        <TocPopover title="Versions" />
        <div className="doc-body">
          <main className="doc-article cl-list">
            <header className="doc-head">
              <p className="doc-kicker">Changelog</p>
              <h1 className="doc-title">Releases</h1>
              <p className="doc-desc">{PAGE.description}</p>
            </header>
            <ol>
              {releases.map((r, i) => (
                <li key={r.version} className="cl-row" data-latest={i === 0 || undefined}>
                  <div className="cl-when">
                    <Link href={`/releases/${r.version}`}>{r.version}</Link>
                    <time dateTime={r.date}>{longDate(r.date)}</time>
                    {i === 0 && <span className="cl-latest">Latest</span>}
                  </div>
                  <article className="cl-entry">
                    <h2 id={r.version} className="cl-entry-title"><Link href={`/releases/${r.version}`}>{r.title}</Link></h2>
                    <p className="cl-entry-desc">{r.description}</p>
                    <Highlights release={r} base={`/releases/${r.version}`} />
                    <Link href={`/releases/${r.version}`} className="cl-read">Read the notes <ArrowRight className="size-4" aria-hidden /></Link>
                  </article>
                </li>
              ))}
            </ol>
          </main>
          <TocAside title="Versions" />
        </div>
      </TocProvider>
    </DocShell>
  );
}
