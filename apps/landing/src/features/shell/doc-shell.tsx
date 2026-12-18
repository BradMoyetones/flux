// The frame of the document pages (releases, download): the header in the flow, the page and the footer.
import type { ReactNode } from "react";
import "@/features/docs/docs.css";
import { BackToTop } from "./back-to-top";
import { SiteFooter } from "./site-footer";
import { SiteHeader } from "./site-header";
import { SmoothScroll } from "./smooth-scroll";

export function DocShell({ children }: { children: ReactNode }) {
  return (
    <>
      <SmoothScroll />
      <div className="doc">
        <SiteHeader className="relative z-20" />
        {children}
      </div>
      <SiteFooter />
      <BackToTop />
    </>
  );
}
