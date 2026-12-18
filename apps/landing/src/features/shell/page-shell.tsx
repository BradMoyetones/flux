// The frame of every page with smooth scroll: fixed header, footer and back to top.
import type { ReactNode } from "react";
import { BackToTop } from "./back-to-top";
import { SiteFooter } from "./site-footer";
import { SiteHeader } from "./site-header";
import { SmoothScroll } from "./smooth-scroll";


export function PageShell({ children }: { children: ReactNode }) {
  return (
    <div className="relative bg-background text-foreground">
      <SmoothScroll />
      <SiteHeader className="fixed inset-x-0 top-0 z-300" />
      <main>{children}</main>
      <SiteFooter />
      <BackToTop />
    </div>
  );
}
