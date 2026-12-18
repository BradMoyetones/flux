import type { ReactNode } from 'react';
import { X } from 'lucide-react';
import { Button } from '@flux/ui/button';
import { ScrollArea } from '@flux/ui/scroll-area';
import { useEditor } from '../use-editor';

/** Pestañas con una línea debajo, pintada sobre el borde de la barra. La lista va con `LINE_TABS`. */
export const LINE_TABS = 'group-data-horizontal/tabs:h-full py-0';
export const LINE_TAB =
    'h-full flex-none px-2 after:!bottom-[-1px] group-data-[variant=line]/tabs-list:data-active:after:bg-primary';

/** La cabecera de un panel de la derecha. */
export function PanelHeader({ children }: { children: ReactNode }) {
    const { arrange } = useEditor();
    return (
        <div className="flex h-9 shrink-0 items-center gap-1.5 border-b pr-1 pl-3">
            {children}
            <Button
                variant="ghost"
                size="icon-sm"
                aria-label="Cerrar el panel"
                onClick={() => arrange({ right: null })}
            >
                <X />
            </Button>
        </div>
    );
}

export function PanelScroll({ children }: { children: ReactNode }) {
    // Radix envuelve el contenido en una tabla, que crece con los textos largos.
    return (
        <ScrollArea className="h-full min-h-0 flex-1 [&_[data-slot=scroll-area-viewport]>div]:!block">
            {children}
        </ScrollArea>
    );
}
