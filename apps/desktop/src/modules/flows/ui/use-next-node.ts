import { useCallback, useState, type MouseEvent } from 'react';
import type { FinalConnectionState } from '@xyflow/react';
import { boxOf } from '../core/connections';
import { landingAt, nextTo } from '../core/layout';
import { parseHandle } from '../core/sides';
import { useFlowStoreApi } from '../core/use-flow-store';
import type { NextNode } from './use-editor';

/**
 * El nodo que se está por crear a partir de un punto de otro: se suelta una línea en el lienzo
 * vacío, y queda ahí, o se hace clic en el punto, y queda al lado.
 */
export function useNextNode() {
    const flow = useFlowStoreApi();
    const [next, setNext] = useState<NextNode | null>(null);

    const dropped = useCallback(
        ({ fromNode, fromHandle, to }: FinalConnectionState) => {
            const node = flow.getState().nodes.find((n) => n.id === fromNode?.id);
            if (!node || !fromHandle || !to) return;
            setNext({
                source: node.id,
                sourceHandle: fromHandle.id ?? null,
                position: landingAt(boxOf(node), to),
            });
        },
        [flow]
    );

    /** `true` si el clic fue en un punto del que se puede salir. */
    const clicked = useCallback(
        (event: MouseEvent, id: string) => {
            const dot = (event.target as Element).closest<HTMLElement>('.react-flow__handle.connectablestart');
            const { nodes } = flow.getState();
            const node = nodes.find((n) => n.id === id);
            const { side } = parseHandle(dot?.dataset.handleid);
            if (!dot || !node || !side) return false;
            setNext({
                source: id,
                sourceHandle: dot.dataset.handleid ?? null,
                position: nextTo(nodes, node.position, side),
            });
            return true;
        },
        [flow]
    );

    const close = useCallback(() => setNext(null), []);
    return { next, dropped, clicked, close };
}
