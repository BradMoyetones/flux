import { useCallback, useEffect, useRef, useState, type MouseEvent } from 'react';
import { Text } from 'lucide-react';
import { cn } from 'cn';
import type { Heading } from '../../lib/notes';

// Índice al estilo de fumadocs (MIT, fuma-nama/fumadocs: components/toc y core/toc), sin sus dependencias:
// - activo es todo título visible al 90 %; si no se ve ninguno, el último que pasó el centro;
// - la pista gris se curva al cambiar de nivel, el tramo activo es el mismo trazo en color y un
//   punto viaja por él hacia donde va el scroll.

const VISIBLE = 0.9;
const lineX = (depth: number) => (depth <= 2 ? 8 : 16);

/** Qué títulos se están leyendo. */
function useActive(headings: Heading[]): boolean[] {
    const [active, setActive] = useState<boolean[]>([]);
    useEffect(() => {
        const ids = headings.map((h) => h.id);
        const visible = new Set<string>();
        const passed = (area: DOMRectReadOnly | null) => {
            const center = area ? (area.top + area.bottom) / 2 : 0;
            return ids
                .filter((id) => (document.getElementById(id)?.getBoundingClientRect().top ?? Infinity) < center)
                .pop();
        };
        const observer = new IntersectionObserver(
            (entries) => {
                for (const { target, intersectionRatio } of entries) {
                    if (intersectionRatio >= VISIBLE) visible.add(target.id);
                    else visible.delete(target.id);
                }
                const last = visible.size ? undefined : passed(entries[0].rootBounds);
                setActive(ids.map((id) => visible.has(id) || id === last));
            },
            { threshold: VISIBLE }
        );
        for (const id of ids) {
            const heading = document.getElementById(id);
            if (heading) observer.observe(heading);
        }
        return () => observer.disconnect();
    }, [headings]);
    return active;
}

interface Place {
    top: number;
    bottom: number;
    /** Largo de la pista hasta `top`. */
    offset: number;
}

export function Toc({ headings }: { headings: Heading[] }) {
    const active = useActive(headings);
    const list = useRef<HTMLDivElement>(null);
    const track = useRef<SVGSVGElement>(null);
    const dot = useRef<HTMLDivElement>(null);
    const places = useRef<Place[]>([]);
    const previous = useRef({ first: 0, last: 0 });
    const activeRef = useRef(active);

    const paint = useCallback(() => {
        const first = activeRef.current.indexOf(true);
        const last = activeRef.current.lastIndexOf(true);
        const start = places.current[first];
        const end = places.current[last];
        if (!start || !end || !track.current || !dot.current) return;
        track.current.style.clipPath = `polygon(0 ${start.top}px, 100% ${start.top}px, 100% ${end.bottom}px, 0 ${end.bottom}px)`;
        const up = first < previous.current.first || last < previous.current.last;
        previous.current = { first, last };
        dot.current.style.offsetDistance = `${up ? start.offset : end.offset + end.bottom - end.top}px`;
        dot.current.style.opacity = '1';
    }, []);

    useEffect(() => {
        activeRef.current = active;
        paint();
    }, [active, paint]);

    // El trazo se mide: un título largo ocupa más de una línea.
    useEffect(() => {
        const box = list.current!;
        const path = track.current!.querySelector('path')!;
        const measure = document.createElementNS('http://www.w3.org/2000/svg', 'path');
        const observer = new ResizeObserver(() => {
            let d = '';
            let length = 0;
            let before: { x: number; bottom: number } | undefined;
            places.current = [...box.querySelectorAll('a')].map((link, i) => {
                const style = getComputedStyle(link);
                const x = lineX(headings[i].depth) + 0.5;
                const top = link.offsetTop + parseFloat(style.paddingTop);
                const bottom = link.offsetTop + link.clientHeight - parseFloat(style.paddingBottom);
                if (before) {
                    const curve = `C ${before.x} ${top - 4} ${x} ${before.bottom + 4} ${x} ${top}`;
                    measure.setAttribute('d', `M${before.x} ${before.bottom} ${curve}`);
                    length += measure.getTotalLength();
                    d += ` ${curve} L${x} ${bottom}`;
                } else {
                    d = `M${x} ${top} L${x} ${bottom}`;
                }
                const place = { top, bottom, offset: length };
                length += bottom - top;
                before = { x, bottom };
                return place;
            });
            path.setAttribute('d', d);
            dot.current!.style.offsetPath = `path("${d}")`;
            paint();
        });
        observer.observe(box);
        return () => observer.disconnect();
    }, [headings, paint]);

    const go = (event: MouseEvent, id: string) => {
        event.preventDefault();
        document.getElementById(id)?.scrollIntoView();
    };

    return (
        <nav aria-label="En esta página">
            <h2 className="mb-3 flex items-center gap-1.5 text-xs text-muted-foreground">
                <Text className="size-3.5" />
                En esta página
            </h2>
            <div ref={list} className="relative flex flex-col">
                <svg
                    ref={track}
                    aria-hidden
                    className="absolute inset-0 size-full transition-[clip-path]"
                    style={{ clipPath: 'inset(0 0 100%)' }}
                >
                    <path className="stroke-primary" fill="none" />
                </svg>
                <div
                    ref={dot}
                    aria-hidden
                    className="absolute top-0 left-0 size-1 rounded-full bg-primary opacity-0 transition-[opacity,offset-distance]"
                />
                {headings.map(({ id, title, depth }, i) => {
                    const x = lineX(depth);
                    const from = lineX(headings[i - 1]?.depth ?? depth);
                    const to = lineX(headings[i + 1]?.depth ?? depth);
                    return (
                        <a
                            key={id}
                            href={`#${id}`}
                            aria-current={active[i] || undefined}
                            onClick={(event) => go(event, id)}
                            className={cn(
                                'relative rounded-sm py-1.5 text-xs outline-none transition-colors wrap-anywhere first:pt-0 last:pb-0 hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring/50',
                                active[i] ? 'text-primary' : 'text-muted-foreground'
                            )}
                            style={{ paddingLeft: x + 12 }}
                        >
                            <svg
                                aria-hidden
                                className="absolute left-0 -z-1 stroke-foreground/10"
                                style={{
                                    top: -6,
                                    height: x === to ? 'calc(100% + 6px)' : '100%',
                                    width: Math.max(from, x) + 9,
                                }}
                            >
                                {from !== x && (
                                    <path
                                        d={`M ${from + 0.5} 0 C ${from + 0.5} 8 ${x + 0.5} 4 ${x + 0.5} 12`}
                                        fill="none"
                                    />
                                )}
                                <line x1={x + 0.5} y1={from === x ? 6 : 12} x2={x + 0.5} y2="100%" />
                            </svg>
                            {title}
                        </a>
                    );
                })}
            </div>
        </nav>
    );
}
