import { MiniMap, useReactFlow, useViewportStore } from '@xyflow/react';
import { create } from 'zustand';
import { persist } from 'zustand/middleware';
import { useShallow } from 'zustand/react/shallow';
import { cn } from 'cn';
import { isNote, noteColor, type CanvasNode } from '../../core/notes';
import { useFlowStore } from '../../core/use-flow-store';
import { useNodeSpecs } from '../../plugins/specs';

/** Si se quiere ver el minimapa. Vale para todos los flujos. */
export const useMinimap = create(persist(() => ({ shown: true }), { name: 'flux.minimap.v1' }));

/** En un lienzo más pequeño taparía más de lo que ayuda. */
const ROOMY = { width: 520, height: 320 };

/** Si en el lienzo cabe el minimapa. */
export const useFitsMinimap = () =>
    useViewportStore(({ width, height }) => width >= ROOMY.width && height >= ROOMY.height);

/** El flujo en pequeño. Solo aparece cuando hay nodos que no caben en la pantalla. */
export function Overview() {
    const shown = useMinimap((s) => s.shown);
    const fits = useFitsMinimap();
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
            return !inside;
        })
    );
    const color = (node: CanvasNode) => {
        // Suave: por encima se tienen que ver los nodos.
        if (isNote(node)) return `color-mix(in srgb, ${noteColor(node.data.color)} 25%, transparent)`;
        if (node.data.status === 'error') return 'var(--destructive)';
        return specs.find((s) => s.type === node.type)?.color ?? 'var(--edge)';
    };

    if (!shown) return null;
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
                '!m-2 overflow-hidden rounded-md border transition-[opacity,visibility]',
                !(fits && visible) && 'invisible opacity-0'
            )}
        />
    );
}
