import { useEffect, useRef, useState, type CSSProperties, type ReactNode } from 'react';
import { ChevronLeft, ChevronRight } from 'lucide-react';
import { cn } from 'cn';
import { Button } from '@flux/ui/button';

/**
 * Una fila de botones o pestañas que, si no cabe, se desplaza en horizontal: sin barra, con los
 * bordes difuminados y una flecha en el lado al que aún se puede ir. La rueda también la mueve.
 */
export function ScrollRow({ className, children }: { className?: string; children: ReactNode }) {
    const ref = useRef<HTMLDivElement>(null);
    const [edges, setEdges] = useState({ start: false, end: false });

    useEffect(() => {
        const row = ref.current;
        if (!row) return;
        const update = () => {
            const start = row.scrollLeft > 1;
            const end = row.scrollLeft + row.clientWidth < row.scrollWidth - 1;
            setEdges((prev) => (prev.start === start && prev.end === end ? prev : { start, end }));
        };
        // Quien no sabe de Mayús + rueda también puede moverla con la rueda normal.
        const wheel = (event: WheelEvent) => {
            if (row.scrollWidth <= row.clientWidth || Math.abs(event.deltaX) >= Math.abs(event.deltaY)) return;
            event.preventDefault();
            row.scrollLeft += event.deltaY;
        };
        const resize = new ResizeObserver(update);
        resize.observe(row);
        if (row.firstElementChild) resize.observe(row.firstElementChild);
        row.addEventListener('scroll', update, { passive: true });
        row.addEventListener('wheel', wheel, { passive: false });
        update();
        return () => {
            resize.disconnect();
            row.removeEventListener('scroll', update);
            row.removeEventListener('wheel', wheel);
        };
    }, []);

    const move = (direction: 1 | -1) => {
        const row = ref.current;
        row?.scrollBy({ left: direction * row.clientWidth * 0.7, behavior: 'smooth' });
    };

    return (
        <div className="relative flex min-w-0 flex-1 self-stretch">
            <div
                ref={ref}
                className="no-scrollbar scroll-fade-x flex min-w-0 flex-1 overflow-x-auto"
                // WebKit aún no tiene `animation-timeline`, y sin eso `scroll-fade-x` difumina los dos bordes
                // siempre. Aquí se apaga el lado al que no se puede ir.
                style={
                    {
                        ...(!edges.start && { '--scroll-fade-s': '0px' }),
                        ...(!edges.end && { '--scroll-fade-e': '0px' }),
                    } as CSSProperties
                }
            >
                <div className={cn('flex w-max min-w-full shrink-0 items-center', className)}>{children}</div>
            </div>
            {edges.start && <Arrow side="start" onClick={() => move(-1)} />}
            {edges.end && <Arrow side="end" onClick={() => move(1)} />}
        </div>
    );
}

function Arrow({ side, onClick }: { side: 'start' | 'end'; onClick: () => void }) {
    const label = side === 'start' ? 'Ver lo anterior' : 'Ver lo siguiente';
    return (
        <Button
            variant="ghost"
            size="icon-xs"
            aria-label={label}
            // Fuera del orden de tabulación: con el teclado ya se llega a cada botón de la fila.
            tabIndex={-1}
            onClick={onClick}
            className={cn('absolute inset-y-0 z-10 my-auto bg-background/80', side === 'start' ? 'left-0' : 'right-0')}
        >
            {side === 'start' ? <ChevronLeft /> : <ChevronRight />}
        </Button>
    );
}
