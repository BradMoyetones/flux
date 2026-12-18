import "@/features/releases/changelog.css";
import { ArrowLeft } from "lucide-react";
import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { longDate } from "@/features/docs/dates";
import { TocAside, TocPopover, TocProvider } from "@/features/docs/toc";
import { getInstallers } from "@/features/download/github";
import { InstallerList } from "@/features/download/installer-list";
import { Highlights } from "@/features/releases/parts";
import { getRelease, listReleases, listVersions } from "@/features/releases/source";
import { JsonLd } from "@/features/seo/json-ld";
import { pageJsonLd, pageMetadata } from "@/features/seo/metadata";
import { DocShell } from "@/features/shell/doc-shell";

export async function generateStaticParams() {
  return (await listVersions()).map((version) => ({ version }));
}

const path = (version: string) => `/releases/${version}`;

export async function generateMetadata({ params }: PageProps<"/releases/[version]">): Promise<Metadata> {
  const { version } = await params;
  if (!(await listVersions()).includes(version)) return {};
  const { meta } = await getRelease(version);
  return pageMetadata({ path: path(version), title: `${meta.title} release notes`, description: meta.description, published: meta.date });
}

export default async function ReleasePage({ params }: PageProps<"/releases/[version]">) {
  const { version } = await params;
  if (!(await listVersions()).includes(version)) notFound(); // and no path outside the list is ever read from disk
  const [{ meta, toc, body }, releases, installers] = await Promise.all([getRelease(version), listReleases(), getInstallers()]);
  const at = releases.findIndex((r) => r.version === version);
  const [newer, older] = [releases[at - 1], releases[at + 1]];
  const items = [...toc, { depth: 2, id: "download", title: "Download" }];

  return (
    <DocShell>
      <JsonLd data={pageJsonLd({ type: "TechArticle", path: path(version), title: meta.title, description: meta.description, parent: { path: "/releases", title: "Releases" }, published: meta.date })} />
      <TocProvider items={items}>
        <TocPopover />
        <div className="doc-body cl-body">
          <nav className="cl-nav" aria-label="Versions">
            <p className="cl-nav-title">Versions</p>
            <ol>
              {releases.map((r) => (
                <li key={r.version}>
                  <Link href={path(r.version)} aria-current={r.version === version ? "page" : undefined}>
                    <time dateTime={r.date}>{r.version}</time>
                    <span>{r.title}</span>
                  </Link>
                </li>
              ))}
            </ol>
          </nav>
          <main className="doc-article">
            <header className="doc-head cl-head">
              <Link href="/releases" className="cl-back"><ArrowLeft className="size-4" aria-hidden /> All releases</Link>
              <p className="doc-kicker">{meta.tag} · <time dateTime={meta.date}>{longDate(meta.date)}</time></p>
              <h1 className="doc-title">{meta.title}</h1>
              <p className="doc-desc">{meta.description}</p>
            </header>
            <Highlights release={meta} />
            <div className="doc-prose">
              {body}
              <h2 id="download">Download</h2>
            </div>
            <InstallerList version={version} installers={installers[version]} />
            <nav className="cl-foot" aria-label="Other versions">
              {older && <Link href={path(older.version)} className="doc-next"><span>Previous</span>← {older.version} · {older.title}</Link>}
              {newer && <Link href={path(newer.version)} className="doc-next" data-newer><span>Next</span>{newer.version} · {newer.title} →</Link>}
            </nav>
          </main>
          <TocAside />
        </div>
      </TocProvider>
    </DocShell>
  );
}
