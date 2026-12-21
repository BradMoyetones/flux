import { Panel, useReactFlow, useViewport } from '@xyflow/react';
import type { MouseEvent } from 'react';
import { ArrowDown, ArrowRight, Group, MapIcon, Maximize, Minus, Plus, StickyNote, WandSparkles } from 'lucide-react';
import type { CanvasNote } from '@flux/api';
import { Button } from '@flux/ui/button';
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from '@flux/ui/dropdown-menu';
import { Separator } from '@flux/ui/separator';
import { Tip } from '@/components/tip';
import { shortcutText, useShortcuts } from '@/shared/shortcuts';
import { boxOf } from '../../core/connections';
import { frameOf, freeSpot, NOTE_SIZE } from '../../core/notes';
import type { Direction } from '../../core/tidy';
import { useFlowStore, useFlowStoreApi } from '../../core/use-flow-store';
import { useEditor } from '../use-editor';
import { NodeSearch } from './node-search';
import { useFitsMinimap, useMinimap } from './overview';

export const FIT = { maxZoom: 1, padding: '6%' } as const;
const SMOOTH = { duration: 200 };

/** Lo que se hace con el lienzo entero: acercarse, verlo todo, anotarlo, ordenarlo y buscar en él. */
export function CanvasTools() {
    const some = useFlowStore((s) => s.nodes.length > 0);
    return (
        <Panel position="bottom-left" className="!m-2 flex items-center rounded-md border bg-card p-0.5">
            <Zoom />
            <Separator orientation="vertical" className="mx-0.5 my-1" />
            <Notes />
            {some && (
                <>
                    <Tidy />
                    <NodeSearch />
                    <MinimapToggle />
                </>
            )}
        </Panel>
    );
}

function Zoom() {
    const { zoom } = useViewport();
    const { zoomIn, zoomOut, zoomTo, fitView } = useReactFlow();
    const further = () => zoomOut(SMOOTH);
    const closer = () => zoomIn(SMOOTH);
    const actualSize = () => zoomTo(1, SMOOTH);
    const fit = () => fitView({ ...FIT, ...SMOOTH });
    useShortcuts({ zoomOut: further, zoomIn: closer, actualSize, fit });

    return (
        <>
            <Tip text="Alejar" keys={shortcutText('zoomOut')} side="top">
                <Button variant="ghost" size="icon-xs" aria-label="Alejar" onClick={further}>
                    <Minus />
                </Button>
            </Tip>
            <Tip text="Volver al 100 %" keys={shortcutText('actualSize')} side="top">
                <Button variant="ghost" size="xs" className="w-11 px-0 font-normal tabular-nums" onClick={actualSize}>
                    {Math.round(zoom * 100)} %
                </Button>
            </Tip>
            <Tip text="Acercar" keys={shortcutText('zoomIn')} side="top">
                <Button variant="ghost" size="icon-xs" aria-label="Acercar" onClick={closer}>
                    <Plus />
                </Button>
            </Tip>
            <Tip text="Ver todo el flujo" keys={shortcutText('fit')} side="top">
                <Button variant="ghost" size="icon-xs" aria-label="Ver todo el flujo" onClick={fit}>
                    <Maximize />
                </Button>
            </Tip>
        </>
    );
}

/** Añadir una nota o un grupo. Un grupo rodea lo que esté elegido; lo demás va al centro de lo que se ve. */
function Notes() {
    const flow = useFlowStoreApi();
    const { screenToFlowPosition } = useReactFlow();
    const picked = useFlowStore((s) => s.nodes.some((n) => n.selected));

    const add = (kind: CanvasNote['kind']) => (event: MouseEvent) => {
        const { nodes, notes, addNote } = flow.getState();
        const chosen = kind === 'group' ? [...nodes, ...notes].filter((n) => n.selected) : [];
        if (chosen.length) return addNote(kind, frameOf(chosen.map(boxOf)));
        const area = event.currentTarget.closest('.react-flow')!.getBoundingClientRect();
        const center = screenToFlowPosition({ x: area.x + area.width / 2, y: area.y + area.height / 2 });
        const { width, height } = NOTE_SIZE[kind];
        const middle = { x: center.x - width / 2, y: center.y - height / 2, width, height };
        addNote(kind, freeSpot(middle, [...nodes, ...notes].map(boxOf)));
    };

    return (
        <>
            <Tip text="Añadir una nota" side="top">
                <Button variant="ghost" size="icon-xs" aria-label="Añadir una nota" onClick={add('note')}>
                    <StickyNote />
                </Button>
            </Tip>
            <Tip
                text={
                    picked ? 'Agrupar lo elegido' : 'Añadir un grupo. Elige antes varios nodos con Mayús para rodearlos'
                }
                side="top"
            >
                <Button
                    variant="ghost"
                    size="icon-xs"
                    aria-label={picked ? 'Agrupar lo elegido' : 'Añadir un grupo'}
                    onClick={add('group')}
                >
                    <Group />
                </Button>
            </Tip>
        </>
    );
}

function MinimapToggle() {
    const shown = useMinimap((s) => s.shown);
    if (!useFitsMinimap()) return null;
    return (
        <Tip text={shown ? 'Ocultar el minimapa' : 'Mostrar el minimapa cuando el flujo no quepa'} side="top">
            <Button
                variant="ghost"
                size="icon-xs"
                aria-label="Minimapa"
                aria-pressed={shown}
                className={shown ? 'bg-accent' : undefined}
                onClick={() => useMinimap.setState({ shown: !shown })}
            >
                <MapIcon />
            </Button>
        </Tip>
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
            <Tip text="Ordenar el flujo" side="top">
                <DropdownMenuTrigger asChild>
                    <Button variant="ghost" size="icon-xs" aria-label="Ordenar el flujo">
                        <WandSparkles />
                    </Button>
                </DropdownMenuTrigger>
            </Tip>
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
