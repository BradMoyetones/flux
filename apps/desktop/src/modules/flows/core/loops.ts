import type { NodeSpec } from '@flux/api';
import type { AppEdge, AppNode } from './flow-document';

type Link = Pick<AppEdge, 'source' | 'target' | 'sourceHandle'>;

/** Como `EACH` en `engine/spec.rs`: de esta salida cuelga lo que se repite, o las herramientas de un agente. */
const EACH = 'each';

/** Lo que se repite dentro de un nodo. Como `bodies` en `engine/plan.rs`. */
export function bodyOf(edges: Link[], repeat: string): Set<string> {
    const reached = new Set<string>();
    const pending = edges.filter((e) => e.source === repeat && e.sourceHandle === EACH).map((e) => e.target);
    while (pending.length) {
        const id = pending.pop()!;
        if (reached.has(id)) continue;
        reached.add(id);
        pending.push(...edges.filter((e) => e.source === id).map((e) => e.target));
    }
    return reached;
}

/**
 * El primer nodo que se repite dentro de otro y a la vez recibe algo de fuera: no se sabría si va
 * una vez o en cada vuelta. Como `Plan::problem` en `engine/plan.rs`.
 */
export function mixedLoop(
    edges: Link[],
    nodes: Pick<AppNode, 'id' | 'type'>[],
    specs: NodeSpec[]
): { node: string; repeat: string } | undefined {
    for (const { id: repeat } of nodes.filter((n) => specs.find((s) => s.type === n.type)?.repeats)) {
        const body = bodyOf(edges, repeat);
        const entersFromOutside = ({ source, target, sourceHandle }: Link) =>
            body.has(target) && !body.has(source) && !(source === repeat && sourceHandle === EACH);
        const edge = edges.find(entersFromOutside);
        if (edge) return { node: edge.target, repeat };
    }
}
