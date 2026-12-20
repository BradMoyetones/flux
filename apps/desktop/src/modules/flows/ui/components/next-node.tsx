import { getBezierPath, Position, useReactFlow, ViewportPortal } from '@xyflow/react';
import { Popover, PopoverAnchor, PopoverContent } from '@flux/ui/popover';
import { boxOf } from '../../core/connections';
import { WIDTH } from '../../core/layout';
import { directSides, HEADER_DOT, parseHandle, type Side } from '../../core/sides';
import { useFlowStore } from '../../core/use-flow-store';
import { useEditor, type NextNode } from '../use-editor';
import { NodePicker } from './node-picker';

const HEIGHT = 56;

/** El hueco del nodo que se está por crear, unido a quien lo alimenta, con la lista para elegirlo. */
export function NextNodePicker({ next, onClose }: { next: NextNode; onClose: () => void }) {
    const { append } = useEditor();
    const { x, y } = next.position;

    return (
        <>
            <NextEdge next={next} />
            <ViewportPortal>
                <Popover open onOpenChange={(open) => !open && onClose()}>
                    <PopoverAnchor asChild>
                        <div
                            className="pointer-events-none absolute rounded-lg border border-dashed border-primary bg-primary/5"
                            style={{ width: WIDTH, height: HEIGHT, transform: `translate(${x}px, ${y}px)` }}
                        />
                    </PopoverAnchor>
                    <PopoverContent className="w-56 p-1">
                        <NodePicker
                            onPick={(spec) => {
                                onClose();
                                append(next, spec);
                            }}
                        />
                    </PopoverContent>
                </Popover>
            </ViewportPortal>
        </>
    );
}

function NextEdge({ next }: { next: NextNode }) {
    const node = useFlowStore((s) => s.nodes.find((n) => n.id === next.source));
    const { getInternalNode } = useReactFlow();
    const dot = getInternalNode(next.source)?.internals.handleBounds?.source?.find((h) => h.id === next.sourceHandle);
    if (!node || !dot) return null;

    const box = { ...next.position, width: WIDTH, height: HEIGHT };
    const { to } = directSides(boxOf(node), box);
    const entry: Record<Side, { x: number; y: number }> = {
        left: { x: box.x, y: box.y + HEADER_DOT },
        right: { x: box.x + WIDTH, y: box.y + HEADER_DOT },
        top: { x: box.x + WIDTH / 2, y: box.y },
        bottom: { x: box.x + WIDTH / 2, y: box.y + HEIGHT },
    };
    const [path] = getBezierPath({
        sourceX: node.position.x + dot.x + dot.width / 2,
        sourceY: node.position.y + dot.y + dot.height / 2,
        sourcePosition: (parseHandle(next.sourceHandle).side ?? 'right') as Position,
        targetX: entry[to].x,
        targetY: entry[to].y,
        targetPosition: to as Position,
    });
    return (
        <ViewportPortal>
            <svg className="pointer-events-none absolute overflow-visible">
                <path d={path} fill="none" stroke="var(--primary)" strokeWidth={1.5} strokeDasharray="5" />
            </svg>
        </ViewportPortal>
    );
}
