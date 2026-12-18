// The rest of the home page: why it runs locally, what is new, and the closing download.
import { ArrowRight, HardDrive, MonitorDown, Scale } from "lucide-react";
import Link from "next/link";
import { buttonVariants } from "@/components/ui/button";
import { site } from "@/config/site";
import type { Installer } from "@/features/download/assets";
import { DownloadButton } from "@/features/download/download-button";
import { longDate } from "@/features/docs/dates";
import type { ReleaseMeta } from "@/features/releases/entry";
import { section, SectionTitle } from "@/features/shell/section";
import { cn } from "@/lib/utils";

const PRINCIPLES = [
  { icon: HardDrive, title: "On your computer", text: "Workflows, runs and secrets live on your machine. No account, no server, nothing to rent." },
  { icon: Scale, title: "Free and open source", text: `Licensed under ${site.license}. Read the code, build it yourself or change it.` },
  { icon: MonitorDown, title: "Windows, macOS and Linux", text: "One app for the three systems, and it updates itself with signed releases." },
];

export function Principles() {
  return (
    <section className={cn(section, "border-y border-border")}>
      <div className="mx-auto grid max-w-6xl gap-10 md:grid-cols-3 md:gap-8">
        {PRINCIPLES.map(({ icon: Icon, title, text }) => (
          <div key={title} className="rise">
            <Icon className="size-5 text-brand" aria-hidden />
            <h2 className="mt-4 text-xl font-bold tracking-[-0.03em]">{title}</h2>
            <p className="mt-2 leading-relaxed text-pretty text-muted-foreground">{text}</p>
          </div>
        ))}
      </div>
    </section>
  );
}

export function Latest({ release }: { release: ReleaseMeta }) {
  const notes = `/releases/${release.version}`;
  return (
    <section id="whats-new" className={section}>
      <SectionTitle eyebrow={`${release.tag} · ${longDate(release.date)}`} title={`What’s new in ${release.title}`}>
        {release.description}
      </SectionTitle>
      <ul className="mx-auto mt-12 grid max-w-5xl gap-3 sm:grid-cols-2">
        {release.highlights.map((h) => (
          <li key={h.title} className="rise">
            <Link href={h.to ? `${notes}#${h.to}` : notes} className="group flex h-full flex-col rounded-2xl border border-border p-5 transition-colors hover:bg-muted">
              <span className="flex items-center justify-between gap-3 font-semibold">
                {h.title}
                <ArrowRight className="size-4 shrink-0 text-muted-foreground transition-transform group-hover:translate-x-0.5" aria-hidden />
              </span>
              <span className="mt-1 text-[15px] leading-relaxed text-muted-foreground">{h.text}</span>
            </Link>
          </li>
        ))}
      </ul>
      <div className="mt-10 flex flex-wrap justify-center gap-3">
        <Link href={notes} className={buttonVariants({ variant: "secondary", size: "lg" })}>Read the release notes</Link>
        <Link href="/releases" className={buttonVariants({ variant: "ghost", size: "lg" })}>All releases <ArrowRight aria-hidden /></Link>
      </div>
    </section>
  );
}

export function Closing({ release, installers }: { release: ReleaseMeta; installers: Installer[] }) {
  return (
    <section className={cn(section, "pb-32 sm:pb-40")}>
      <div className="rise mx-auto flex max-w-3xl flex-col items-center text-center">
        <h2 className="text-[clamp(40px,7vw,76px)] leading-[0.98] font-bold tracking-[-0.05em] text-balance">Put your work on autopilot.</h2>
        <p className="mt-5 max-w-lg text-[17px] leading-relaxed text-pretty text-muted-foreground">
          Free for Windows, macOS and Linux. Version {release.version}, released {longDate(release.date)}.
        </p>
        <DownloadButton installers={installers} className="mt-10" />
        <Link href="/download" className="mt-6 text-sm font-medium text-muted-foreground transition-colors hover:text-foreground">Other systems and installers</Link>
      </div>
    </section>
  );
}
