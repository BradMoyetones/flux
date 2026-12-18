"use client";

// Table of contents in the style of fumadocs (MIT; packages/base-ui/src/components/toc/default.tsx,
// layouts/docs/page/slots/toc.tsx and core/src/toc.tsx of fuma-nama/fumadocs, adapted without its dependencies):
// - active: every heading 90 % visible; if none is, the last one past the middle of the screen;
// - a grey track that curves when the level changes (x = 8, 16, 24); the active stretch is the same stroke in colour,
//   clipped with clip-path, and a 4 px dot travels along it (offset-path) in the direction of the scroll;
// - below 1280 px, a sticky bar with a progress ring, the current heading and the drop-down list.
import { createContext, use, useCallback, useEffect, useRef, useState, type ReactNode } from "react";
import { ChevronDown, Text } from "lucide-react";
import type { TocItem } from "./compile.ts";

const VISIBLE_RATIO = 0.9;
const BASE = 8;
const lineOffset = (depth: number) => (depth <= 2 ? BASE : depth === 3 ? 8 + BASE : 16 + BASE);
const itemOffset = (depth: number) => (depth <= 2 ? 12 + BASE : depth === 3 ? 24 + BASE : 36 + BASE);

const TocContext = createContext<{ items: TocItem[]; active: boolean[] }>({ items: [], active: [] });

export function TocProvider({ items, children }: { items: TocItem[]; children: ReactNode }) {
  const [active, setActive] = useState<boolean[]>(() => items.map(() => false));
  useEffect(() => {
    const ids = items.map((i) => i.id);
    const visible = new Set<string>();
    let current: string | undefined;
    // No heading in view: the last one above the middle
    const above = (root: DOMRectReadOnly | null) => {
      if (!root) return;
      const center = (root.top + root.bottom) / 2;
      let id: string | undefined;
      for (const x of ids) {
        const r = document.getElementById(x)?.getBoundingClientRect();
        if (!r || r.height === 0) continue;
        if (r.top >= center) break;
        id = x;
      }
      return id;
    };
    const io = new IntersectionObserver(
      (entries) => {
        for (const e of entries) {
          if (e.intersectionRatio >= VISIBLE_RATIO) visible.add(e.target.id);
          else visible.delete(e.target.id);
        }
        if (current === undefined || !visible.has(current)) current = ids.find((x) => visible.has(x)) ?? above(entries[0]!.rootBounds);
        setActive(ids.map((x) => (visible.size === 0 ? x === current : visible.has(x))));
      },
      { threshold: VISIBLE_RATIO },
    );
    for (const x of ids) {
      const el = document.getElementById(x);
      if (el) io.observe(el);
    }
    return () => io.disconnect();
  }, [items]);
  return <TocContext value={{ items, active }}>{children}</TocContext>;
}

interface Pos {
  x: number;
  top: number;
  bottom: number;
  /** length of the track down to `top` */
  offset: number;
}

function TocItems({ onPick }: { onPick?: () => void }) {
  const { items, active } = use(TocContext);
  const box = useRef<HTMLDivElement>(null);
  const svg = useRef<SVGSVGElement>(null);
  const thumb = useRef<HTMLDivElement>(null);
  const positions = useRef(new Map<string, Pos>());
  const prev = useRef<{ start: number; end: number; isUp: boolean } | undefined>(undefined);
  const activeRef = useRef(active);

  const paint = useCallback(() => {
    const flags = activeRef.current;
    const start = flags.indexOf(true);
    const end = flags.lastIndexOf(true);
    const first = start >= 0 && positions.current.get(items[start]!.id);
    const last = end >= 0 && positions.current.get(items[end]!.id);
    if (!first || !last || !svg.current || !thumb.current) return;
    svg.current.style.clipPath = `polygon(0 ${first.top}px, 100% ${first.top}px, 100% ${last.bottom}px, 0 ${last.bottom}px)`;
    const p = prev.current;
    const isUp = p !== undefined && (p.start > start || p.end > end || (p.start === start && p.end === end && p.isUp));
    prev.current = { start, end, isUp };
    thumb.current.style.offsetDistance = `${isUp ? first.offset : last.offset + last.bottom - last.top}px`;
    thumb.current.style.opacity = "1";
  }, [items]);

  useEffect(() => {
    activeRef.current = active;
    paint();
  }, [active, paint]);

  // Measure after layout: the stroke follows the links even if the width changes
  useEffect(() => {
    const container = box.current!;
    const track = container.firstElementChild as HTMLDivElement;
    const path = svg.current!.querySelector("path")!;
    const segment = document.createElementNS("http://www.w3.org/2000/svg", "path");
    const ro = new ResizeObserver(() => {
      if (container.clientHeight === 0) return;
      const anchors = new Map([...container.getElementsByTagName("a")].map((a) => [a.getAttribute("href"), a]));
      let d = "";
      let width = 0;
      let height = 0;
      let length = 0;
      let last: Pos | undefined;
      positions.current.clear();
      for (const item of items) {
        const a = anchors.get(`#${item.id}`);
        if (!a) continue;
        const s = getComputedStyle(a);
        const x = lineOffset(item.depth) + 0.5;
        const top = a.offsetTop + parseFloat(s.paddingTop);
        const bottom = a.offsetTop + a.clientHeight - parseFloat(s.paddingBottom);
        if (last) {
          const curve = `C ${last.x} ${top - 4} ${x} ${last.bottom + 4} ${x} ${top}`;
          d += ` ${curve} L${x} ${bottom}`;
          segment.setAttribute("d", `M${last.x} ${last.bottom} ${curve}`);
          length += segment.getTotalLength();
        } else d += `M${x} ${top} L${x} ${bottom}`;
        last = { x, top, bottom, offset: length };
        positions.current.set(item.id, last);
        length += bottom - top;
        width = Math.max(width, x + 8);
        height = Math.max(height, bottom);
      }
      path.setAttribute("d", d);
      track.style.width = `${width}px`;
      track.style.height = `${height}px`;
      thumb.current!.style.offsetPath = `path("${d}")`;
      paint();
    });
    ro.observe(container);
    return () => ro.disconnect();
  }, [items, paint]);

  return (
    <div ref={box} className="relative flex flex-col">
      <div className="absolute top-0 left-0">
        <svg ref={svg} className="absolute size-full transition-[clip-path]" style={{ clipPath: "polygon(0 0, 100% 0, 100% 0, 0 0)" }}>
          <path className="stroke-primary" strokeWidth="1" fill="none" />
        </svg>
        <div ref={thumb} className="absolute left-0 size-1 rounded-full bg-primary opacity-0 transition-[opacity,offset-distance]" />
      </div>
      {items.map((item, i) => (
        <TocLink key={item.id} item={item} prev={items[i - 1]} next={items[i + 1]} active={active[i]} onPick={onPick} />
      ))}
    </div>
  );
}

function TocLink({ item, prev, next, active, onPick }: { item: TocItem; prev?: TocItem; next?: TocItem; active?: boolean; onPick?: () => void }) {
  const l1 = lineOffset(item.depth);
  const l0 = lineOffset(prev?.depth ?? item.depth);
  const l2 = lineOffset(next?.depth ?? item.depth);
  return (
    <a
      href={`#${item.id}`}
      data-active={active}
      onClick={onPick}
      className={`relative py-1.5 text-sm wrap-anywhere text-muted-foreground transition-colors hover:text-foreground data-[active=true]:text-primary ${prev ? "" : "pt-0"} ${next ? "" : "pb-0"}`}
      style={{ paddingInlineStart: itemOffset(item.depth) }}
    >
      <svg
        aria-hidden
        className="absolute left-0 -z-1"
        style={{ top: -6, height: l1 !== l2 ? "100%" : "calc(100% + 6px)", width: Math.max(l0, l1) + 9 }}
      >
        {l0 !== l1 && (
          <path d={`M ${l0 + 0.5} 0 C ${l0 + 0.5} 8 ${l1 + 0.5} 4 ${l1 + 0.5} 12`} strokeWidth="1" fill="none" className="stroke-foreground/10" />
        )}
        <line x1={l1 + 0.5} y1={l0 === l1 ? 6 : 12} x2={l1 + 0.5} y2="100%" strokeWidth="1" className="stroke-foreground/10" />
      </svg>
      {item.title}
    </a>
  );
}

/** Right column (≥1280 px) */
export function TocAside({ title }: { title?: string }) {
  return (
    <aside className="doc-aside">
      <h2 className="inline-flex items-center gap-1.5 text-sm text-muted-foreground">
        <Text className="size-4" aria-hidden />
        {title ?? "On this page"}
      </h2>
      <div className="doc-toc-scroll">
        <TocItems />
      </div>
    </aside>
  );
}

/** Sticky bar on narrow screens: progress, current heading and the drop-down list */
export function TocPopover({ title }: { title?: string }) {
  const { items, active } = use(TocContext);
  const [open, setOpen] = useState(false);
  const current = active.indexOf(true);
  const progress = (active.lastIndexOf(true) + 1) / Math.max(1, items.length);
  const showItem = current !== -1 && !open;
  const r = 9 - 1.5;
  const c = 2 * Math.PI * r;
  const label = items[current]?.title;
  return (
    <div className="doc-popover" data-open={open || undefined}>
      <button
        type="button"
        aria-expanded={open}
        onClick={() => setOpen((o) => !o)}
        className="flex h-10 w-full items-center gap-2.5 px-4 text-start text-sm text-muted-foreground md:px-6"
      >
        <svg viewBox="0 0 18 18" className={`size-4.5 shrink-0 ${open ? "text-primary" : ""}`} role="progressbar" aria-valuenow={progress} aria-valuemin={0} aria-valuemax={1}>
          <circle cx="9" cy="9" r={r} fill="none" strokeWidth="1.5" className="stroke-current/25" />
          <circle cx="9" cy="9" r={r} fill="none" strokeWidth="1.5" stroke="currentColor" strokeDasharray={c} strokeDashoffset={c - progress * c} strokeLinecap="round" transform="rotate(-90 9 9)" className="transition-all" />
        </svg>
        <span className="flex-1 grid *:col-start-1 *:row-start-1 *:my-auto">
          <span className={`truncate transition-[opacity,translate,color] ${open ? "text-foreground" : ""} ${showItem ? "pointer-events-none -translate-y-full opacity-0" : ""}`}>
            {title ?? "On this page"}
          </span>
          <span className={`truncate transition-[opacity,translate] ${showItem ? "" : "pointer-events-none translate-y-full opacity-0"}`}>{label}</span>
        </span>
        <ChevronDown className={`mx-0.5 size-4 shrink-0 transition-transform ${open ? "rotate-180" : ""}`} aria-hidden />
      </button>
      {open && (
        <div className="doc-toc-scroll max-h-[50vh] px-4 md:px-6">
          <TocItems onPick={() => setOpen(false)} />
        </div>
      )}
    </div>
  );
}
