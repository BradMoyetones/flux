import { MiniMap, useReactFlow, useViewportStore } from '@xyflow/react';
import { useShallow } from 'zustand/react/shallow';
import { cn } from 'cn';
import { isNote, noteColor, type CanvasNode } from '../../core/notes';
import { useFlowStore } from '../../core/use-flow-store';
import { useNodeSpecs } from '../../plugins/specs';

/** En un lienzo más estrecho taparía más de lo que ayuda. */
const ROOMY = 400;

/** El flujo en pequeño. Solo aparece cuando hay nodos que no caben en la pantalla. */
export function Overview() {
    const nodes = useFlowStore((s) => s.nodes);
    const notes = useFlowStore((s) => s.notes);
    const specs = useNodeSpecs();
    const { getNodesBounds, setCenter, getZoom } = useReactFlow();
    const bounds = getNodesBounds([...notes, ...nodes]);
    const visible = useViewportStore(
        useShallow(({ width, height, transform: [x, y, zoom] }) => {
            const [left, top] = [bounds.x * zoom + x, bounds.y * zoom + y];
            const inside =
                left >= 0 && top >= 0 && left + bounds.width * zoom <= width && top + bounds.height * zoom <= height;
            return width >= ROOMY && !inside;
        })
    );
    const color = (node: CanvasNode) => {
        // Suave: por encima se tienen que ver los nodos.
        if (isNote(node)) return `color-mix(in srgb, ${noteColor(node.data.color)} 25%, transparent)`;
        if (node.data.status === 'error') return 'var(--destructive)';
        return specs.find((s) => s.type === node.type)?.color ?? 'var(--edge)';
    };

    return (
        <MiniMap<CanvasNode>
            width={160}
            height={100}
            pannable
            zoomable
            nodeColor={color}
            nodeBorderRadius={12}
            onClick={(_, { x, y }) => setCenter(x, y, { zoom: getZoom(), duration: 200 })}
            // Se esconde sin quitarlo: al arrastrarlo puede llegar a verse todo y se cortaría a medias.
            className={cn(
                '!m-2 !mb-6 overflow-hidden rounded-md border transition-[opacity,visibility]',
                !visible && 'invisible opacity-0'
            )}
        />
    );
}
