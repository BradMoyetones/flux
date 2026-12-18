"use client";
// The edge light of the cards: one listener per group tells every .glow where the pointer is (home.css paints it).
import type { ReactNode } from "react";

export function GlowGroup({ className, children }: { className?: string; children: ReactNode }) {
  return (
    <div
      className={className}
      onPointerMove={(e) => {
        if (e.pointerType !== "mouse") return;
        for (const el of e.currentTarget.querySelectorAll<HTMLElement>(".glow")) {
          const b = el.getBoundingClientRect();
          el.style.setProperty("--mx", `${e.clientX - b.left}px`);
          el.style.setProperty("--my", `${e.clientY - b.top}px`);
        }
      }}
    >
      {children}
    </div>
  );
}
