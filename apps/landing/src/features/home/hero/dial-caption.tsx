"use client";
// The figure's label, the time on the dial (counters driven by CSS, home.css) and the pause (WCAG 2.2.2: what moves on
// its own can be stopped). The choice is remembered.
import { Pause, Play } from "lucide-react";
import { useEffect, useSyncExternalStore } from "react";

const PAUSED = "flux-hero-paused";
const listeners = new Set<() => void>();
const paused = {
  get: () => {
    try {
      return localStorage.getItem(PAUSED) === "1";
    } catch {
      return false;
    }
  },
  toggle: () => {
    try {
      localStorage.setItem(PAUSED, paused.get() ? "0" : "1");
    } catch {}
    listeners.forEach((l) => l());
  },
  subscribe: (l: () => void) => {
    listeners.add(l);
    return () => {
      listeners.delete(l);
    };
  },
};

export function DialCaption() {
  const stopped = useSyncExternalStore(paused.subscribe, paused.get, () => false);
  useEffect(() => {
    document.querySelector("[data-hero]")?.toggleAttribute("data-paused", stopped);
  }, [stopped]);
  const Icon = stopped ? Play : Pause;
  return (
    <p className="flex items-center gap-1.5 rounded-lg bg-background/80 ps-2.5 pe-1 font-mono text-xs text-muted-foreground backdrop-blur-sm">
      FIG. 01 · A day on your desktop · <span className="dial-clock tabular-nums text-foreground" aria-hidden />
      <button
        type="button"
        onClick={paused.toggle}
        aria-label={stopped ? "Resume the animation" : "Pause the animation"}
        className="grid size-6 place-items-center rounded-md transition-colors hover:text-foreground focus-visible:ring-3 focus-visible:ring-ring/50 focus-visible:outline-none motion-reduce:hidden"
      >
        <Icon className="size-3" aria-hidden />
      </button>
    </p>
  );
}
