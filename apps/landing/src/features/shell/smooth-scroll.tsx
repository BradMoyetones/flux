"use client";
// Smooth scroll with inertia (Lenis, configured like getartcraft.com); the hero reads scrollY, so it inherits the momentum.
// Off with reduced motion.
// naiveDimensions: Lenis caches scrollHeight and only renews it when a ResizeObserver sees <html> change (debounced 250 ms);
// if the content grows another way the limit goes stale and scrolling stops before the end. With it, Lenis reads the
// live limit (scrollHeight − clientHeight) on every calculation.
import Lenis from "lenis";
import { useEffect } from "react";

export function SmoothScroll() {
  useEffect(() => {
    if (matchMedia("(prefers-reduced-motion: reduce)").matches) return;
    const lenis = new Lenis({ lerp: 0.12, anchors: true, autoRaf: true, naiveDimensions: true });
    return () => lenis.destroy();
  }, []);
  return null;
}
