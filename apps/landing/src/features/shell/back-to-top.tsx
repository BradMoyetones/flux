"use client";
// Back to top: a button in the bottom-right corner, shown after 400 px of scroll. Once per page.
// Lenis follows native scrolling, so the same scrollTo works with and without it.
import { ArrowUp } from "lucide-react";
import { useSyncExternalStore } from "react";
import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils";

const subscribe = (notify: () => void) => {
  addEventListener("scroll", notify, { passive: true });
  addEventListener("resize", notify);
  return () => {
    removeEventListener("scroll", notify);
    removeEventListener("resize", notify);
  };
};

export function BackToTop() {
  const shown = useSyncExternalStore(subscribe, () => scrollY > 400, () => false);
  return (
    <Button
      variant="secondary"
      size="icon-lg"
      aria-label="Back to top"
      title="Back to top"
      inert={!shown}
      onClick={() => {
        scrollTo({ top: 0, behavior: matchMedia("(prefers-reduced-motion: reduce)").matches ? "instant" : "smooth" });
        // The button hides: keyboard focus continues from the top of the page
        document.querySelector<HTMLElement>("header a")?.focus({ preventScroll: true });
      }}
      className={cn(
        "fixed end-4 bottom-[max(1rem,env(safe-area-inset-bottom))] z-200 shadow-(--glass-shadow) ring-1 ring-black/6 duration-300 ease-out motion-reduce:transition-none sm:end-6 sm:bottom-6 dark:ring-white/10",
        !shown && "pointer-events-none translate-y-3 opacity-0",
      )}
    >
      <ArrowUp aria-hidden />
    </Button>
  );
}
