import type { NodeSpec } from '@flux/api';
import type { AppEdge, AppNode } from './flow-document';
import { nodeOutputs } from './outputs';
import { directSides, type Box, type Side } from './sides';

type Link = Pick<AppEdge, 'source' | 'target' | 'sourceHandle'>;

/** ¿Se llega de un nodo al otro siguiendo las conexiones? */
export function reaches(edges: Pick<Link, 'source' | 'target'>[], from: string, to: string): boolean {
    const seen = new Set<string>();
    const pending = [from];
    while (pending.length) {
        const id = pending.pop()!;
        if (id === to) return true;
        if (seen.has(id)) continue;
        seen.add(id);
        pending.push(...edges.filter((e) => e.source === id).map((e) => e.target));
    }
    return false;
}

/** Por qué no se puede hacer esa conexión, dicho a la persona; `undefined` si se puede. */
export function connectionProblem(
    link: Link,
    edges: Link[],
    nodes: Pick<AppNode, 'id' | 'type' | 'data'>[],
    specs: NodeSpec[]
): string | undefined {
    if (link.source === link.target) return 'Un nodo no se puede conectar consigo mismo.';
    const [from, to] = [link.source, link.target].map((id) => nodes.find((n) => n.id === id));
    if (specs.find((s) => s.type === to?.type)?.trigger) {
        return `El flujo empieza por «${to?.data.label}»: no puede ir después de otro nodo.`;
    }
    const outputs = from ? nodeOutputs(specs, from) : [];
    const port = link.sourceHandle ?? null;
    if (!outputs.some((o) => o.id === port)) {
        return `Elige de qué salida sale: ${outputs.map((o) => `«${o.label}»`).join(' o ')}.`;
    }
    if (edges.some((e) => e.source === link.source && e.target === link.target && (e.sourceHandle ?? null) === port)) {
        return 'Esos dos nodos ya están conectados.';
    }
    if (reaches(edges, link.target, link.source)) {
        return `«${to?.data.label}» ya se ejecuta antes que «${from?.data.label}»: el flujo daría vueltas sin terminar.`;
    }
}

export const boxOf = ({ position, measured }: AppNode): Box => ({
    ...position,
    width: measured?.width ?? 224,
    height: measured?.height ?? 90,
});

/** Los lados de una conexión: los elegidos a mano y, si no, los más directos. */
export function sidesOf(edge: Pick<AppEdge, 'data'>, from: AppNode, to: AppNode): { from: Side; to: Side } {
    const direct = directSides(boxOf(from), boxOf(to));
    return { from: edge.data?.fromSide ?? direct.from, to: edge.data?.toSide ?? direct.to };
}

/** Pone un nodo en medio de una conexión: entra por donde entraba y sale hacia donde iba. */
export function splitEdge(edges: AppEdge[], id: string, node: string, port: string | null): AppEdge[] {
    return edges.flatMap((edge) => {
        if (edge.id !== id) return [edge];
        const { source, sourceHandle, target, targetHandle, data } = edge;
        return [
            { id: crypto.randomUUID(), source, sourceHandle, target: node, data: { fromSide: data?.fromSide } },
            {
                id: crypto.randomUUID(),
                source: node,
                sourceHandle: port,
                target,
                targetHandle,
                data: { toSide: data?.toSide },
            },
        ];
    });
}
