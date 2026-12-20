import dagre from '@dagrejs/dagre';
import { boxOf, reaches, sidesOf } from './connections';
import type { AppEdge, AppNode } from './flow-document';
import type { Output } from './outputs';
import { HEADER_DOT } from './sides';

/** Hacia dónde se lee el flujo. */
export type Direction = 'right' | 'down';

/**
 * Coloca el flujo entero, sin líneas que se crucen si se puede evitar. Quien va después queda más
 * a la derecha (o más abajo) y las salidas de un nodo conservan su orden. El flujo empieza donde estaba.
 * `groups` dice en qué grupo está cada cosa: los nodos de un grupo quedan juntos y sin otros en medio.
 */
export function tidyNodes(
    nodes: AppNode[],
    edges: AppEdge[],
    direction: Direction,
    outputs: (node: AppNode) => Output[],
    groups: Map<string, string> = new Map()
): AppNode[] {
    const graph = new dagre.graphlib.Graph({ compound: true });
    graph.setDefaultEdgeLabel(() => ({}));
    graph.setGraph(
        direction === 'right'
            ? { rankdir: 'LR', nodesep: 40, ranksep: 64 }
            : { rankdir: 'TB', nodesep: 48, ranksep: 64 }
    );

    for (const node of nodes) {
        const { width, height } = boxOf(node);
        // dagre alinea los centros y las líneas salen de la cabecera: con ella en el centro, van rectas.
        const reach = 2 * Math.max(HEADER_DOT, height - HEADER_DOT);
        graph.setNode(node.id, { width, height: direction === 'right' ? reach : height });
    }
    for (const group of new Set(groups.values())) graph.setNode(group, {});
    for (const [id, group] of groups) graph.setParent(id, group);
    for (const { source, target } of edges) graph.setEdge(source, target);

    // dagre ordena entre sí lo que está en el mismo sitio: con uno dentro de un grupo, cuenta el grupo.
    const around = (id: string): string[] => [id, ...(groups.has(id) ? around(groups.get(id)!) : [])];
    const siblings = (a: string, b: string) => {
        const [above, below] = [around(a), around(b)];
        const pair = above.flatMap((x) =>
            below.filter((y) => x !== y && groups.get(x) === groups.get(y)).map((y) => [x, y])
        );
        return pair[0];
    };

    // «Sí» va antes que «No». Dos órdenes que se contradicen no tienen solución: vale el primero.
    const order: { source: string; target: string }[] = [];
    for (const node of nodes) {
        const children = outputs(node).flatMap(({ id }) =>
            edges.filter((e) => e.source === node.id && (e.sourceHandle ?? null) === id).map((e) => e.target)
        );
        children.slice(1).forEach((target, i) => {
            const [left, right] = siblings(children[i], target) ?? [];
            if (left && !reaches(order, right, left)) order.push({ source: left, target: right });
        });
    }
    dagre.layout(graph, { constraints: order.map(({ source, target }) => ({ left: source, right: target })) });

    const corners = nodes.map((node) => {
        const { width, height } = boxOf(node);
        const { x, y } = graph.node(node.id) as { x: number; y: number };
        return { x: x - width / 2, y: y - (direction === 'right' ? HEADER_DOT : height / 2) };
    });
    const shift = (axis: 'x' | 'y') =>
        Math.min(...nodes.map((n) => n.position[axis])) - Math.min(...corners.map((c) => c[axis]));
    const [dx, dy] = [shift('x'), shift('y')];
    return nodes.map((node, i) => ({
        ...node,
        position: { x: Math.round(corners[i].x + dx), y: Math.round(corners[i].y + dy) },
    }));
}

/**
 * Las conexiones de un flujo recién ordenado. Cada una va por el lado más directo; hacia abajo, las que
 * se irían por un costado (dos nodos separados a lo ancho) también bajan.
 */
export function tidyEdges(edges: AppEdge[], nodes: AppNode[], direction: Direction): AppEdge[] {
    const byId = new Map(nodes.map((n) => [n.id, n]));
    return edges.map((edge) => {
        const [from, to] = [byId.get(edge.source), byId.get(edge.target)];
        const sideways = direction === 'down' && from && to && sidesOf({}, from, to).from !== 'bottom';
        return { ...edge, data: sideways ? { fromSide: 'bottom', toSide: 'top' } : undefined };
    });
}
