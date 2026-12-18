import { ArrowRight } from "lucide-react";
import Link from "next/link";
import type { ReactNode } from "react";
import { site } from "@/config/site";
import { longDate } from "@/features/docs/dates";
import { DownloadButton } from "@/features/download/download-button";
import { getInstallers } from "@/features/download/github";
import { InstallerList } from "@/features/download/installer-list";
import { OsIcon } from "@/features/download/os-icon";
import { listReleases } from "@/features/releases/source";
import { JsonLd } from "@/features/seo/json-ld";
import { pageJsonLd, pageMetadata } from "@/features/seo/metadata";
import { DocShell } from "@/features/shell/doc-shell";

const PAGE = { path: "/download", title: "Download Flux", description: "Download Flux for Windows, macOS (Apple Silicon and Intel) and Linux (AppImage, deb and rpm). Free and open source." };

export const metadata = pageMetadata({ ...PAGE, absoluteTitle: true });

function Step({ title, children }: { title: string; children: ReactNode }) {
  return (
    <li>
      <p className="font-medium text-foreground">{title}</p>
      <div className="mt-1 space-y-2">{children}</div>
    </li>
  );
}

const code = "rounded-md bg-muted px-1.5 py-0.5 font-mono text-[0.85em] text-foreground";

export default async function DownloadPage() {
  const [[latest], installers] = await Promise.all([listReleases(), getInstallers()]);
  const files = installers[latest!.version] ?? [];
  const name = (format: string) => files.find((i) => i.format === format)?.name ?? `Flux.${format}`;

  return (
    <DocShell>
      <JsonLd data={pageJsonLd(PAGE)} />
      <main className="mx-auto max-w-5xl px-4 pt-16 pb-24 sm:px-6 sm:pt-24">
        <header className="flex flex-col items-center text-center">
          <p className="font-mono text-sm text-muted-foreground">
            {latest!.tag} · <time dateTime={latest!.date}>{longDate(latest!.date)}</time>
          </p>
          <h1 className="mt-3 text-[clamp(40px,7vw,72px)] leading-[0.95] font-bold tracking-[-0.045em]">Download Flux</h1>
          <p className="mt-5 max-w-xl text-[17px] leading-relaxed text-pretty text-muted-foreground">
            Free and open source, for Windows, macOS and Linux. Once installed, Flux keeps itself up to date.
          </p>
          <DownloadButton installers={files} className="mt-9" />
          <Link href={`/releases/${latest!.version}`} className="mt-6 inline-flex items-center gap-1.5 text-sm font-medium transition-colors hover:text-muted-foreground">
            What’s new in {latest!.title} <ArrowRight className="size-4" aria-hidden />
          </Link>
        </header>

        <section id="installers" aria-labelledby="installers-title" className="mt-20 scroll-mt-8">
          <h2 id="installers-title" className="text-2xl font-bold tracking-[-0.03em]">All installers</h2>
          <p className="mt-2 mb-6 text-muted-foreground">Version {latest!.version}. Older versions are on each <Link href="/releases" className="font-medium text-foreground underline underline-offset-3">release</Link>.</p>
          <InstallerList version={latest!.version} installers={files} />
        </section>

        <section aria-labelledby="install-title" className="mt-20">
          <h2 id="install-title" className="text-2xl font-bold tracking-[-0.03em]">Installing</h2>
          <p className="mt-2 max-w-2xl text-muted-foreground">
            Flux is not signed with an Apple or Microsoft certificate yet, so the first launch asks you to confirm it. The code is on{" "}
            <a href={site.github} className="font-medium text-foreground underline underline-offset-3">GitHub</a>, and every update Flux installs is signed.
          </p>
          <div className="mt-8 grid gap-6 text-[15px] leading-relaxed text-muted-foreground md:grid-cols-3">
            <div className="rounded-2xl border border-border p-5">
              <h3 className="flex items-center gap-2 font-semibold text-foreground"><OsIcon os="windows" className="size-4" /> Windows</h3>
              <ol className="mt-4 space-y-4">
                <Step title="Run the installer">
                  <p>Open <span className={code}>{name("exe")}</span> and follow the steps.</p>
                </Step>
                <Step title="If SmartScreen stops it">
                  <p>Choose <strong className="text-foreground">More info</strong>, then <strong className="text-foreground">Run anyway</strong>.</p>
                </Step>
              </ol>
            </div>
            <div className="rounded-2xl border border-border p-5">
              <h3 className="flex items-center gap-2 font-semibold text-foreground"><OsIcon os="macos" className="size-4" /> macOS</h3>
              <ol className="mt-4 space-y-4">
                <Step title="Drag Flux to Applications">
                  <p>Open the <span className={code}>.dmg</span> for your chip and drag Flux into the Applications folder.</p>
                </Step>
                <Step title="Allow it once">
                  <p>If macOS says it cannot verify Flux, open <strong className="text-foreground">System Settings → Privacy &amp; Security</strong> and choose <strong className="text-foreground">Open Anyway</strong>.</p>
                  <p>If it says Flux is damaged, run <span className={code}>xattr -cr /Applications/Flux.app</span> in Terminal.</p>
                </Step>
              </ol>
            </div>
            <div className="rounded-2xl border border-border p-5">
              <h3 className="flex items-center gap-2 font-semibold text-foreground"><OsIcon os="linux" className="size-4" /> Linux</h3>
              <ol className="mt-4 space-y-4">
                <Step title="AppImage, any distribution">
                  <p>Make it executable with <span className={code}>chmod +x {name("AppImage")}</span>, then open it.</p>
                </Step>
                <Step title="Debian and Ubuntu">
                  <p><span className={code}>sudo apt install ./{name("deb")}</span></p>
                </Step>
                <Step title="Fedora and openSUSE">
                  <p><span className={code}>sudo dnf install ./{name("rpm")}</span></p>
                  <p><span className={code}>sudo zypper install ./{name("rpm")}</span></p>
                </Step>
              </ol>
            </div>
          </div>
        </section>
      </main>
    </DocShell>
  );
}
