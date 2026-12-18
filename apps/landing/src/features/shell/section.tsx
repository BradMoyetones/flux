// Shared pieces of the home page, with the measurements of the Crater Core landings.
import type { ReactNode } from "react";

/** A section with an anchor that the fixed header does not cover */
export const section = "scroll-mt-24 px-4 py-20 sm:px-6 sm:py-28";

/** A Crater Core card; `glow` gives it the edge light that follows the pointer (glow.tsx) */
export const card = "glow relative rounded-[24px] bg-card p-6 ring-1 ring-black/6 dark:ring-white/10 sm:p-8";

export function SectionTitle({ eyebrow, title, children }: { eyebrow: string; title: string; children?: ReactNode }) {
  return (
    <div className="rise mx-auto max-w-2xl text-center">
      <p className="font-mono text-sm text-muted-foreground">{eyebrow}</p>
      <h2 className="mt-3 text-[clamp(32px,5vw,52px)] leading-[1.02] font-bold tracking-[-0.045em] text-balance">{title}</h2>
      {children && <p className="mt-4 text-[17px] leading-relaxed text-pretty text-muted-foreground">{children}</p>}
    </div>
  );
}
