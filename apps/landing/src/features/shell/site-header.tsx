// Glass header, with the measurements of the Crater Core sites: mark, menu in the centre and, on the right, theme,
// GitHub and download.
import { Download } from "lucide-react";
import Link from "next/link";
import { type CSSProperties } from "react";
import { buttonVariants } from "@/components/ui/button";
import { NAV, site } from "@/config/site";
import { ThemeToggle } from "@/features/theme/theme-toggle";
import { cn } from "@/lib/utils";
import { GitHubIcon } from "./github-icon";
import { Wordmark } from "./logo";
import { MobileMenu } from "./mobile-menu";

/** Staggered entrance (.reveal in globals.css): order within the group and the second it starts at */
export const reveal = (i: number, at = 0.2) => ({ style: { "--i": i, "--at": `${at}s` } as CSSProperties });

/** `className`: how it is placed (fixed over the page, or in the flow on document pages) */
export function SiteHeader({ className }: { className: string }) {
  return (
    <header className={`${className} px-3 pt-3 sm:px-6 sm:pt-4`}>
      {/* The ends grow equally (flex-1), so the centre stays centred however wide the name and the buttons are */}
      <nav aria-label="Main" {...reveal(0, 0.5)} className="reveal mx-auto flex h-14 max-w-6xl items-center gap-4 rounded-2xl bg-(--glass) px-2 shadow-(--glass-shadow) ring-1 ring-black/6 backdrop-blur-xl dark:ring-white/10">
        <div className="flex flex-1">
          <Link href="/" aria-label={`${site.name} home`} className="ms-2 rounded-lg">
            <Wordmark />
          </Link>
        </div>
        <div className="hidden items-center gap-7 text-sm text-muted-foreground lg:flex">
          {NAV.map((l) => (
            <Link key={l.href} href={l.href} className="transition-colors hover:text-foreground">{l.label}</Link>
          ))}
        </div>
        <div className="flex flex-1 items-center justify-end gap-1">
          <ThemeToggle />
          <a href={site.github} aria-label="Flux on GitHub" className={cn(buttonVariants({ variant: "ghost", size: "icon" }), "hidden sm:inline-flex")}>
            <GitHubIcon className="size-[18px]" />
          </a>
          <Link href="/download" className={cn(buttonVariants(), "max-[380px]:hidden")}>
            <Download aria-hidden /> Download
          </Link>
          <MobileMenu />
        </div>
      </nav>
    </header>
  );
}
