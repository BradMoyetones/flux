import { useEffect, useState, type ReactNode } from 'react';
import { create } from 'zustand';
import { persist } from 'zustand/middleware';
import { PanelLeft, Search, X } from 'lucide-react';
import { cn } from 'cn';
import { Button } from '@flux/ui/button';
import { InputGroup, InputGroupAddon, InputGroupButton, InputGroupInput } from '@flux/ui/input-group';
import { ResizableHandle, ResizablePanel, ResizablePanelGroup, usePanelRef } from '@flux/ui/resizable';
import { Tip } from '@/components/tip';
import { isMac, shortcut } from '@/shared/utils/platform';

/** El ancho lo comparten todas las pantallas. El editor decide aparte si se ve: lo guarda cada pestaña. */
const useSidebar = create(persist(() => ({ width: 220, open: true }), { name: 'flux.sidebar.v1' }));

/** El panel de la izquierda y su borde, que se arrastra. Va directamente en un `ResizablePanelGroup`. */
export function SidePanel({ children }: { children: ReactNode }) {
    const [width] = useState(() => useSidebar.getState().width);
    const panel = usePanelRef();

    // Si aparece porque la ventana acaba de crecer, su ancho se calculó con el tamaño de antes.
    useEffect(() => {
        const frame = requestAnimationFrame(() => panel.current?.resize(width));
        return () => cancelAnimationFrame(frame);
    }, [panel, width]);

    return (
        <>
            <ResizablePanel
                id="left"
                panelRef={panel}
                defaultSize={width}
                minSize={180}
                maxSize={360}
                groupResizeBehavior="preserve-pixel-size"
                onResize={({ inPixels }) => useSidebar.setState({ width: Math.round(inPixels) })}
            >
                {children}
            </ResizablePanel>
            <ResizableHandle />
        </>
    );
}

/** `what`: lo que hay en el panel («los nodos»). */
export function SidebarToggle({ open, what, onToggle }: { open: boolean; what: string; onToggle: () => void }) {
    const text = `${open ? 'Ocultar' : 'Mostrar'} ${what}`;
    return (
        <Tip text={text} keys={shortcut('B')}>
            <Button variant="ghost" size="icon-sm" aria-label={text} onClick={onToggle}>
                <PanelLeft />
            </Button>
        </Tip>
    );
}

/** La barra de arriba de una pantalla. */
export const VIEW_BAR = 'flex h-9 shrink-0 items-center gap-1 border-b bg-background px-1.5';

/** Una pantalla con panel a la izquierda, como el editor: barra arriba, y el panel se estira y se oculta. */
export function SidebarLayout({
    what,
    bar,
    sidebar,
    children,
}: {
    what: string;
    bar: ReactNode;
    sidebar: ReactNode;
    children: ReactNode;
}) {
    const open = useSidebar((s) => s.open);
    const toggle = () => useSidebar.setState((s) => ({ open: !s.open }));

    useEffect(() => {
        const onKeyDown = (e: KeyboardEvent) => {
            if (!(isMac() ? e.metaKey : e.ctrlKey) || e.altKey || e.shiftKey || e.key.toLowerCase() !== 'b') return;
            if (document.querySelector('[role=dialog],[role=alertdialog]')) return;
            e.preventDefault();
            toggle();
        };
        window.addEventListener('keydown', onKeyDown);
        return () => window.removeEventListener('keydown', onKeyDown);
    }, []);

    return (
        <div className="flex h-full flex-col">
            <header className={VIEW_BAR}>
                <SidebarToggle open={open} what={what} onToggle={toggle} />
                {bar}
            </header>
            <ResizablePanelGroup orientation="horizontal" className="min-h-0 flex-1">
                {open && <SidePanel>{sidebar}</SidePanel>}
                <ResizablePanel id="main" minSize={320} className="bg-background">
                    {children}
                </ResizablePanel>
            </ResizablePanelGroup>
        </div>
    );
}

export function SidebarSearch({
    value,
    placeholder,
    onChange,
}: {
    value: string;
    placeholder: string;
    onChange: (value: string) => void;
}) {
    return (
        <div className="p-2">
            <InputGroup className="bg-background/60">
                <InputGroupAddon>
                    <Search className="size-3.5" />
                </InputGroupAddon>
                <InputGroupInput
                    value={value}
                    onChange={(e) => onChange(e.target.value)}
                    placeholder={placeholder}
                    aria-label={placeholder}
                />
                {value && (
                    <InputGroupAddon align="inline-end">
                        <InputGroupButton size="icon-xs" aria-label="Limpiar" onClick={() => onChange('')}>
                            <X />
                        </InputGroupButton>
                    </InputGroupAddon>
                )}
            </InputGroup>
        </div>
    );
}

export function SidebarGroup({ title, children }: { title: string; children: ReactNode }) {
    return (
        <section className="pb-2">
            <h3 className="px-2 py-1 text-[11px] leading-4 text-muted-foreground">{title}</h3>
            {children}
        </section>
    );
}

/** Una fila del panel. `active`: la que se está viendo. */
export const sidebarRow = (active = false) =>
    cn(
        'group flex h-7 w-full items-center gap-2 rounded-md px-2 text-left outline-none focus-visible:ring-2 focus-visible:ring-ring/50',
        active ? 'bg-accent font-medium text-accent-foreground' : 'text-foreground/80 hover:bg-foreground/5'
    );
