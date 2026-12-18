// The Crater Core footer: columns, a closing line and the giant faded name.
import Link from "next/link";
import { NAV, site } from "@/config/site";
import { Wordmark } from "./logo";

const COLS = [
  { title: "Product", links: NAV },
  {
    title: "Project",
    links: [
      { label: "Source code", href: site.github },
      { label: "Report a bug", href: `${site.github}/issues/new/choose` },
      { label: "License", href: `${site.github}/blob/main/LICENSE` },
    ],
  },
];

export function SiteFooter() {
  return (
    <footer className="relative overflow-hidden border-t border-border px-4 pt-20 sm:px-6">
      <div className="mx-auto max-w-6xl">
        <div className="grid grid-cols-2 gap-x-6 gap-y-10 md:grid-cols-[2fr_1fr_1fr] md:gap-12">
          <div className="col-span-2 md:col-span-1">
            <Wordmark />
            <p className="mt-3 max-w-sm leading-relaxed text-muted-foreground">{site.description}</p>
          </div>
          {COLS.map((c) => (
            <nav key={c.title} aria-label={c.title}>
              <p className="text-sm font-semibold">{c.title}</p>
              <ul className="mt-4 space-y-3 text-sm text-muted-foreground">
                {c.links.map((l) => (
                  <li key={l.href}>
                    <Link href={l.href} className="transition-colors hover:text-foreground">{l.label}</Link>
                  </li>
                ))}
              </ul>
            </nav>
          ))}
        </div>
        <div className="mt-16 flex flex-col gap-2 border-t border-border pt-6 text-sm text-muted-foreground sm:flex-row sm:justify-between">
          <p>© 2026 {site.name} · Free software under the {site.license} license</p>
          <a href={site.author.url} className="transition-colors hover:text-foreground">Made by {site.author.name}</a>
        </div>
      </div>
      {/* The giant name, fading downwards */}
      <p
        aria-hidden
        className="pointer-events-none mt-6 mb-[-0.2em] bg-linear-to-b from-foreground/[0.14] to-foreground/0 bg-clip-text text-center text-[24vw] leading-[0.8] font-bold tracking-[-0.06em] whitespace-nowrap text-transparent select-none"
      >
        FLUX
      </p>
    </footer>
  );
}
