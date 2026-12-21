import { memo, useState } from 'react';
import {
    BaseEdge,
    EdgeToolbar,
    getBezierPath,
    Position,
    useReactFlow,
    useViewportStore,
    type EdgeProps,
} from '@xyflow/react';
import { Plus, Trash2 } from 'lucide-react';
import { Button } from '@flux/ui/button';
import { Popover, PopoverContent, PopoverTrigger } from '@flux/ui/popover';
import { Tip } from '@/components/tip';
import { shortcutText } from '@/shared/shortcuts';
import type { CanvasEdge } from '../use-connections';
import { useEditor } from '../use-editor';
import { NodePicker } from './node-picker';

/** Más lejos no se lee nada y la etiqueta, que no encoge, taparía los nodos. */
const READABLE_ZOOM = 0.6;
/** En una línea más corta, en píxeles, los botones van al lado: encima taparían sus extremos. */
const ROOMY = 96;
const ASIDE = 8;

/**
 * Una conexión. En el medio dice de qué salida viene; al señalarla o elegirla, deja poner un nodo
 * ahí mismo o quitarla.
 */
export const FlowEdge = memo((props: EdgeProps<CanvasEdge>) => {
    const { id, data, selected, markerEnd, sourceX, sourceY, targetX, targetY, sourcePosition } = props;
    const [path, x, y] = getBezierPath(props);
    const [picking, setPicking] = useState(false);
    const readable = useViewportStore((s) => s.transform[2] >= READABLE_ZOOM);
    const short = useViewportStore((s) => Math.hypot(targetX - sourceX, targetY - sourceY) * s.transform[2] < ROOMY);
    const active = data?.pointed || picking || !!selected;
    const upright = sourcePosition === Position.Top || sourcePosition === Position.Bottom;
    const aside = upright ? ({ x: x + ASIDE, alignX: 'left' } as const) : ({ y: y - ASIDE, alignY: 'bottom' } as const);

    return (
        <>
            <BaseEdge id={id} path={path} markerEnd={markerEnd} />
            <EdgeToolbar
                edgeId={id}
                x={x}
                y={y}
                {...(active && short && aside)}
                isVisible={active || (!!data?.label && readable)}
                // Usar un botón no es elegir la conexión.
                onClick={(event) => event.stopPropagation()}
                className="nodrag nopan flex h-6 items-center rounded-full border bg-popover p-px text-[11px] text-muted-foreground shadow-sm"
            >
                {active ? (
                    <EdgeActions id={id} picking={picking} onPicking={setPicking} />
                ) : (
                    <span className="max-w-24 truncate px-2">{data?.label}</span>
                )}
            </EdgeToolbar>
        </>
    );
});

FlowEdge.displayName = 'FlowEdge';

interface EdgeActionsProps {
    id: string;
    picking: boolean;
    onPicking: (open: boolean) => void;
}

function EdgeActions({ id, picking, onPicking }: EdgeActionsProps) {
    const { insert } = useEditor();
    const { deleteElements } = useReactFlow();

    return (
        <>
            <Popover open={picking} onOpenChange={onPicking}>
                <Tip text="Poner un nodo aquí" side="top">
                    <PopoverTrigger asChild>
                        <Button
                            variant="ghost"
                            size="icon-xs"
                            className="size-5 rounded-full"
                            aria-label="Poner un nodo aquí"
                        >
                            <Plus />
                        </Button>
                    </PopoverTrigger>
                </Tip>
                <PopoverContent className="w-56 p-1">
                    <NodePicker
                        onPick={(spec) => {
                            onPicking(false);
                            insert(id, spec);
                        }}
                    />
                </PopoverContent>
            </Popover>
            <Tip text="Eliminar la conexión" keys={shortcutText('remove')} side="top">
                <Button
                    variant="ghost"
                    size="icon-xs"
                    className="size-5 rounded-full hover:text-destructive"
                    aria-label="Eliminar la conexión"
                    onClick={() => deleteElements({ edges: [{ id }] })}
                >
                    <Trash2 />
                </Button>
            </Tip>
        </>
    );
}
