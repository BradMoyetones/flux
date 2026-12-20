import type { AppEdge, AppNode } from './flow-document';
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
    nodes: Pick<AppNode, 'id' | 'data'>[],
    outputs: { id: string; label: string }[]
): string | undefined {
    if (link.source === link.target) return 'Un nodo no se puede conectar consigo mismo.';
    if (outputs.length && !outputs.some((o) => o.id === link.sourceHandle)) {
        return `Elige de qué salida sale: ${outputs.map((o) => `«${o.label}»`).join(' o ')}.`;
    }
    const port = link.sourceHandle ?? null;
    if (edges.some((e) => e.source === link.source && e.target === link.target && (e.sourceHandle ?? null) === port)) {
        return 'Esos dos nodos ya están conectados.';
    }
    if (reaches(edges, link.target, link.source)) {
        const name = (id: string) => nodes.find((n) => n.id === id)?.data.label;
        return `«${name(link.target)}» ya se ejecuta antes que «${name(link.source)}»: el flujo daría vueltas sin terminar.`;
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
