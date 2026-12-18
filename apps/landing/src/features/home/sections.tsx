// The rest of the home page, as figures like the hero and the run: why it runs locally (FIG. 03), the release log
// (FIG. 04) and the closing download over the dial standing up (FIG. 05). Motion in home.css.
import { ArrowRight } from "lucide-react";
import Link from "next/link";
import type { CSSProperties } from "react";
import { buttonVariants } from "@/components/ui/button";
import { site } from "@/config/site";
import type { Installer } from "@/features/download/assets";
import { DownloadButton } from "@/features/download/download-button";
import { longDate } from "@/features/docs/dates";
import type { ReleaseMeta } from "@/features/releases/entry";
import { section } from "@/features/shell/section";
import { cn } from "@/lib/utils";
import { DialFace, dialTiming } from "./hero/day-dial";

const LEAD = "Your workflows, runs and secrets live on your machine.";
const REST = `No account, no server, nothing to rent. Free and open source under ${site.license}: read the code, build it yourself or change it. One app for Windows, macOS and Linux, and it updates itself with signed releases.`;

/** FIG. 03: the ink arrives word by word while, beside it, the computer is drawn with everything inside it */
export function Principles() {
  const words = [...LEAD.split(" ").map((w) => ({ w, lead: true })), ...REST.split(" ").map((w) => ({ w, lead: false }))];
  return (
    <section aria-label="Why Flux runs on your computer" className="mani border-y border-border">
      <div className="mani-stage px-4 sm:px-6">
        <div className="mani-grid mx-auto w-full max-w-6xl">
          <p className="ink text-[clamp(25px,3.4vw,44px)] leading-[1.14] font-bold tracking-[-0.035em] text-pretty" style={{ "--n": words.length } as CSSProperties}>
            {words.map(({ w, lead }, i) => (
              <span key={i} data-lead={lead || undefined} style={{ "--i": i } as CSSProperties}>{w} </span>
            ))}
          </p>
          <figure className="mani-fig min-w-0">
            <Machine />
            <figcaption className="mt-4 font-mono text-xs text-muted-foreground">FIG. 03 · Where your data lives</figcaption>
          </figure>
        </div>
      </div>
    </section>
  );
}

const ROWS: [string, string][] = [["workflows/", "12"], ["runs/", "1 284"], ["secrets/", "••••••"]];
const TAGS = [["Windows", 46], ["macOS", 152], ["Linux", 258]] as const;
const order = (i: number) => ({ "--i": i }) as CSSProperties;
const step = (k: number) => ({ "--k": k }) as CSSProperties;

/** The computer, in line: what Flux keeps inside it, and the cloud it never reaches */
function Machine() {
  return (
    <svg viewBox="0 0 520 380" aria-hidden className="fig block w-full overflow-visible" fill="none" stroke="currentColor" strokeWidth={1.5} strokeLinecap="round" strokeLinejoin="round">
      {/* Screen, deck and hinge */}
      <rect className="draw" style={order(0)} x="40" y="40" width="300" height="208" rx="16" pathLength={1} />
      <rect className="draw" style={order(1)} x="54" y="54" width="272" height="180" rx="8" pathLength={1} strokeOpacity={0.3} />
      <path className="draw" style={order(2)} d="M14 268H366L350 292H30Z" pathLength={1} />
      <path className="draw" style={order(3)} d="M160 268V274H220V268" pathLength={1} strokeOpacity={0.4} />
      {/* What is inside */}
      {ROWS.map(([name, value], i) => (
        <g key={name} className="fig-in" style={step(i)}>
          <rect x="74" y={78 + 50 * i} width="232" height="36" rx="9" className="fill-muted" stroke="none" />
          <text x="90" y={101 + 50 * i} className="fill-foreground font-mono text-[13px]" stroke="none">{name}</text>
          <text x="290" y={101 + 50 * i} textAnchor="end" className="fill-muted-foreground font-mono text-[13px]" stroke="none">{value}</text>
        </g>
      ))}
      {/* The cloud, outside, and the line that never gets there */}
      <path className="fig-cloud" d="M450 178h44a26 26 0 0 0 0-52 36 36 0 0 0-68-12 28 28 0 0 0-14 64Z" strokeDasharray="4 6" />
      <text x="466" y="206" textAnchor="middle" className="fig-cloud fill-muted-foreground font-mono text-[12px]" stroke="none">the cloud</text>
      <path className="fig-wire" d="M340 150H368" strokeDasharray="3 6" />
      <g className="fig-cross">
        <path className="stroke-brand" d="M374 144l12 12m0-12l-12 12" strokeWidth={2} />
        <text x="380" y="130" textAnchor="middle" className="fill-brand font-mono text-[12px]" stroke="none">0 bytes</text>
      </g>
      {/* The three systems */}
      {TAGS.map(([name, x], i) => (
        <g key={name} className="fig-tag" style={step(i)}>
          <rect x={x} y="320" width="86" height="30" rx="15" strokeOpacity={0.35} />
          <text x={x + 43} y="340" textAnchor="middle" className="fill-foreground font-mono text-[12px]" stroke="none">{name}</text>
        </g>
      ))}
    </svg>
  );
}

/** FIG. 04: the newest releases on a rail that fills as it is read */
export function Releases({ releases }: { releases: ReleaseMeta[] }) {
  const latest = releases[0]!;
  return (
    <section id="whats-new" className={section}>
      <div className="mx-auto grid max-w-6xl gap-12 lg:grid-cols-[5fr_7fr] lg:gap-16">
        <div className="rise lg:sticky lg:top-32 lg:self-start">
          <p className="font-mono text-sm text-muted-foreground">FIG. 04 · Release log</p>
          <h2 className="mt-3 text-[clamp(30px,4.4vw,48px)] leading-[1.02] font-bold tracking-[-0.045em] text-balance">What’s new in {latest.title}</h2>
          <p className="mt-4 max-w-md text-[17px] leading-relaxed text-pretty text-muted-foreground">{latest.description}</p>
          <div className="mt-8 flex flex-wrap gap-3">
            <Link href={`/releases/${latest.version}`} className={buttonVariants({ variant: "secondary", size: "lg" })}>Read the release notes</Link>
            <Link href="/releases" className={buttonVariants({ variant: "ghost", size: "lg" })}>All releases <ArrowRight aria-hidden /></Link>
          </div>
        </div>
        <ol className="rel-rail relative">
          <span aria-hidden className="absolute top-2 bottom-8 left-[7px] w-px bg-border">
            <span className="rel-fill block h-full w-full origin-top bg-brand" />
          </span>
          {releases.map((r, i) => (
            <li key={r.version} className="rise relative ps-10 pb-12 last:pb-0">
              <span aria-hidden className={cn("rel-dot absolute top-1 left-0 size-[15px] rounded-full border-2 border-border bg-background", i === 0 && "rel-latest")} />
              <p className="flex items-center gap-2 font-mono text-xs text-muted-foreground">
                {r.tag} · {longDate(r.date)}
                {i === 0 && <span className="rounded-full bg-brand px-2 py-0.5 font-sans text-[11px] font-semibold text-brand-foreground">Latest</span>}
              </p>
              <h3 className="mt-2 text-xl font-bold tracking-[-0.03em]">
                <Link href={`/releases/${r.version}`} className="transition-colors hover:text-brand">{r.title}</Link>
              </h3>
              <p className="mt-1.5 max-w-xl leading-relaxed text-pretty text-muted-foreground">{r.description}</p>
              {r.highlights.length > 0 && (
                <ul className="mt-4 flex flex-wrap gap-2">
                  {r.highlights.slice(0, 4).map((h) => (
                    <li key={h.title}>
                      <Link
                        href={h.to ? `/releases/${r.version}#${h.to}` : `/releases/${r.version}`}
                        title={h.text}
                        className="group inline-flex items-center gap-1.5 rounded-full bg-muted px-3 py-1.5 text-sm font-medium transition-colors hover:bg-accent"
                      >
                        {h.title}
                        <ArrowRight className="size-3.5 text-muted-foreground transition-transform group-hover:translate-x-0.5" aria-hidden />
                      </Link>
                    </li>
                  ))}
                </ul>
              )}
            </li>
          ))}
        </ol>
      </div>
    </section>
  );
}

/** FIG. 05: the dial again, standing up this time, with the next run waiting */
export function Closing({ release, installers }: { release: ReleaseMeta; installers: Installer[] }) {
  return (
    <section className={cn(section, "close relative overflow-clip pb-32 sm:pb-40")} style={dialTiming}>
      <div aria-hidden className="close-dial pointer-events-none absolute top-1/2 left-1/2 text-foreground">
        <DialFace className="close-face" />
        <div className="dial-sweep" />
      </div>
      <div className="rise relative mx-auto flex max-w-3xl flex-col items-center text-center">
        <div aria-hidden className="pointer-events-none absolute top-1/2 left-1/2 -z-10 h-[130%] w-[min(820px,110vw)] -translate-x-1/2 -translate-y-1/2 bg-[radial-gradient(closest-side,var(--background)_55%,transparent)]" />
        <p className="mb-6 inline-flex items-center gap-2 rounded-full bg-muted px-3 py-1 font-mono text-xs text-muted-foreground">
          <span className="close-next size-1.5 rounded-full bg-brand" /> Next run · tomorrow 09:00
        </p>
        <h2 className="text-[clamp(40px,7vw,76px)] leading-[0.98] font-bold tracking-[-0.05em] text-balance">Put your work on autopilot.</h2>
        <p className="mt-5 max-w-lg text-[17px] leading-relaxed text-pretty text-muted-foreground">
          Free for Windows, macOS and Linux. Version {release.version}, released {longDate(release.date)}.
        </p>
        <DownloadButton installers={installers} className="mt-10" />
        <Link href="/download" className="mt-6 text-sm font-medium text-muted-foreground transition-colors hover:text-foreground">Other systems and installers</Link>
      </div>
      <p className="relative mt-16 text-center font-mono text-xs text-muted-foreground">FIG. 05 · Same time tomorrow</p>
    </section>
  );
}
