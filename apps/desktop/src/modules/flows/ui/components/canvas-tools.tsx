import { Panel, useReactFlow, useViewport } from '@xyflow/react';
import { ArrowDown, ArrowRight, Maximize, Minus, Plus, WandSparkles } from 'lucide-react';
import { Button } from '@flux/ui/button';
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from '@flux/ui/dropdown-menu';
import { Separator } from '@flux/ui/separator';
import type { Direction } from '../../core/tidy';
import { useFlowStore } from '../../core/use-flow-store';
import { useEditor } from '../use-editor';
import { NodeSearch } from './node-search';

export const FIT = { maxZoom: 1, padding: '6%' } as const;
const SMOOTH = { duration: 200 };

/** Lo que se hace con el lienzo entero: acercarse, verlo todo, ordenarlo y buscar en él. */
export function CanvasTools() {
    const some = useFlowStore((s) => s.nodes.length > 0);
    return (
        <Panel position="bottom-left" className="!m-2 flex items-center rounded-md border bg-card p-0.5">
            <Zoom />
            {some && (
                <>
                    <Separator orientation="vertical" className="mx-0.5 !h-4 self-center" />
                    <Tidy />
                    <NodeSearch />
                </>
            )}
        </Panel>
    );
}

function Zoom() {
    const { zoom } = useViewport();
    const { zoomIn, zoomOut, zoomTo, fitView } = useReactFlow();
    return (
        <>
            <Button variant="ghost" size="icon-xs" aria-label="Alejar" onClick={() => zoomOut(SMOOTH)}>
                <Minus />
            </Button>
            <Button
                variant="ghost"
                size="xs"
                className="w-11 px-0 font-normal tabular-nums"
                title="Volver al 100 %"
                onClick={() => zoomTo(1, SMOOTH)}
            >
                {Math.round(zoom * 100)} %
            </Button>
            <Button variant="ghost" size="icon-xs" aria-label="Acercar" onClick={() => zoomIn(SMOOTH)}>
                <Plus />
            </Button>
            <Button
                variant="ghost"
                size="icon-xs"
                aria-label="Ver todo el flujo"
                title="Ver todo el flujo"
                onClick={() => fitView({ ...FIT, ...SMOOTH })}
            >
                <Maximize />
            </Button>
        </>
    );
}

function Tidy() {
    const { tidy } = useEditor();
    const { fitView } = useReactFlow();
    const run = (direction: Direction) => {
        tidy(direction);
        // Cuando el lienzo ya tiene las posiciones nuevas.
        requestAnimationFrame(() => fitView({ ...FIT, ...SMOOTH }));
    };

    return (
        <DropdownMenu>
            <DropdownMenuTrigger asChild>
                <Button variant="ghost" size="icon-xs" aria-label="Ordenar el flujo" title="Ordenar el flujo">
                    <WandSparkles />
                </Button>
            </DropdownMenuTrigger>
            <DropdownMenuContent side="top" align="start">
                <DropdownMenuItem onSelect={() => run('right')}>
                    <ArrowRight />
                    Hacia la derecha
                </DropdownMenuItem>
                <DropdownMenuItem onSelect={() => run('down')}>
                    <ArrowDown />
                    Hacia abajo
                </DropdownMenuItem>
            </DropdownMenuContent>
        </DropdownMenu>
    );
}
