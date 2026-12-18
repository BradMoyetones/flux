// The home hero: the headline with the Crater Core entrance, the stream and the workflow (flow-scene.tsx). The section is
// taller than the screen and its stage stays put while the workflow assembles; with reduced motion it is one screen.
import { ArrowRight, Braces, Clock, GitBranch, Globe, Hourglass, MessageCircle, type LucideIcon } from "lucide-react";
import Link from "next/link";
import type { CSSProperties } from "react";
import { buttonVariants } from "@/components/ui/button";
import { site } from "@/config/site";
import type { Installer } from "@/features/download/assets";
import { DownloadButton } from "@/features/download/download-button";
import type { ReleaseMeta } from "@/features/releases/entry";
import { GitHubIcon } from "@/features/shell/github-icon";
import { reveal } from "@/features/shell/site-header";
import { cn } from "@/lib/utils";
import { FlowCaption, FlowScene } from "./flow-scene";
import { NODES, type NodeId } from "./graph";

const ICONS: Record<NodeId, LucideIcon> = { schedule: Clock, http: Globe, extract: Braces, branch: GitBranch, whatsapp: MessageCircle, wait: Hourglass };

export function Hero({ latest, installers }: { latest: ReleaseMeta; installers: Installer[] }) {
  return (
    <section className="relative h-[260svh] motion-reduce:h-svh">
      <div className="sticky top-0 flex h-svh min-h-150 items-center justify-center overflow-hidden px-4 pt-24 pb-16">
        <FlowScene />
        {/* The workflow: placed by the scene, which also lights each node as the run reaches it */}
        <div aria-hidden className="pointer-events-none absolute inset-0 z-100">
          {NODES.map((node) => {
            const Icon = ICONS[node.id];
            return (
              <div
                key={node.id}
                data-node={node.id}
                data-state="idle"
                className="flow-node absolute top-(--ty) left-(--tx) w-42 opacity-0 lg:top-(--y) lg:left-(--x) lg:w-44"
                style={{ "--x": `${node.at[0] * 100}%`, "--y": `${node.at[1] * 100}%`, "--tx": `${node.tall[0] * 100}%`, "--ty": `${node.tall[1] * 100}%` } as CSSProperties}
              >
                <span className="flow-node-icon"><Icon className="size-4" /></span>
                <span className="min-w-0">
                  <span className="block truncate text-[13px] font-semibold">{node.title}</span>
                  <span className="block truncate font-mono text-[11px] text-muted-foreground">{node.detail}</span>
                </span>
                <span className="flow-node-status" />
              </div>
            );
          })}
        </div>
        <div data-hero-text className="relative z-200 flex w-full max-w-4xl flex-col items-center text-center">
          {/* A clear pocket behind the text */}
          <div aria-hidden className="pointer-events-none absolute top-1/2 left-1/2 -z-10 h-[125%] w-[min(900px,112vw)] -translate-x-1/2 -translate-y-1/2 bg-[radial-gradient(closest-side,var(--background)_50%,transparent)]" />
          <Link
            href={`/releases/${latest.version}`}
            {...reveal(0)}
            className="reveal group mb-7 inline-flex items-center gap-2 rounded-full bg-muted py-1 ps-1 pe-3 text-xs font-medium text-muted-foreground transition-colors hover:text-foreground"
          >
            <span className="rounded-full bg-brand px-2 py-0.5 font-semibold text-brand-foreground">{latest.tag}</span>
            {latest.title} is out
            <ArrowRight className="size-3.5 transition-transform group-hover:translate-x-0.5" aria-hidden />
          </Link>
          <h1 {...reveal(1)} className="reveal text-[clamp(44px,8.6vw,92px)] leading-[0.95] font-bold tracking-[-0.05em] text-balance">
            Automations that run on your desktop.
          </h1>
          <p {...reveal(2)} className="reveal mt-6 max-w-xl text-[17px] leading-relaxed text-pretty text-muted-foreground sm:text-lg">
            Chain APIs, WhatsApp and your own data with nodes. Flux runs your workflows on a schedule, on your computer, with nothing in the cloud.
          </p>
          <div {...reveal(3)} className="reveal mt-10 w-full">
            <DownloadButton installers={installers}>
              <a href={site.github} className={cn(buttonVariants({ variant: "secondary", size: "lg" }), "h-12 px-6 text-base")}>
                <GitHubIcon className="size-4" /> Source code
              </a>
            </DownloadButton>
          </div>
        </div>
        <div className="absolute inset-x-0 bottom-5 z-200 flex justify-center">
          <FlowCaption />
        </div>
      </div>
    </section>
  );
}
