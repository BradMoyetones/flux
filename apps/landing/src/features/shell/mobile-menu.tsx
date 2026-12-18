"use client";
// Menu for narrow screens: a native popover (the browser handles the top layer, Esc and tapping outside), with the header's glass.
import { Menu, X } from "lucide-react";
import Link from "next/link";
import { useRef } from "react";
import { buttonVariants } from "@/components/ui/button";
import { NAV, site } from "@/config/site";
import { cn } from "@/lib/utils";
import { Wordmark } from "./logo";

const ID = "mobile-menu";

export function MobileMenu() {
  const ref = useRef<HTMLDivElement>(null);
  const close = () => ref.current?.hidePopover();
  const item = "rounded-xl px-3 py-3 text-[17px] font-semibold transition-colors hover:bg-foreground/5";
  return (
    <>
      <button type="button" popoverTarget={ID} aria-label="Open the menu" className={cn(buttonVariants({ variant: "ghost", size: "icon" }), "hover:bg-foreground/5 lg:hidden")}>
        <Menu className="size-[18px]" aria-hidden />
      </button>
      <div ref={ref} id={ID} popover="auto" className="mobile-menu inset-x-3 top-3 w-auto flex-col rounded-2xl bg-(--glass) p-2 text-foreground shadow-(--glass-shadow) ring-1 ring-black/6 backdrop-blur-xl sm:inset-x-6 sm:top-4 lg:hidden dark:ring-white/10">
        <div className="flex h-10 items-center justify-between">
          <Wordmark className="ms-2" />
          <button type="button" popoverTarget={ID} popoverTargetAction="hide" aria-label="Close the menu" className={cn(buttonVariants({ variant: "ghost", size: "icon" }), "hover:bg-foreground/5")}>
            <X className="size-[18px]" aria-hidden />
          </button>
        </div>
        <nav aria-label="Menu" className="mt-2 flex flex-col">
          {NAV.map((l) => (
            <Link key={l.href} href={l.href} onClick={close} className={item}>{l.label}</Link>
          ))}
          <a href={site.github} className={item}>GitHub</a>
        </nav>
        <Link href="/download" onClick={close} className={cn(buttonVariants({ size: "lg" }), "mt-2")}>Download Flux</Link>
      </div>
    </>
  );
}
