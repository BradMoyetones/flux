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
 */
export function tidyNodes(
    nodes: AppNode[],
    edges: AppEdge[],
    direction: Direction,
    outputs: (node: AppNode) => Output[]
): AppNode[] {
    const graph = new dagre.graphlib.Graph();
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
    for (const { source, target } of edges) graph.setEdge(source, target);

    // «Sí» va antes que «No». Dos órdenes que se contradicen no tienen solución: vale el primero.
    const order: { source: string; target: string }[] = [];
    for (const node of nodes) {
        const children = outputs(node).flatMap(({ id }) =>
            edges.filter((e) => e.source === node.id && (e.sourceHandle ?? null) === id).map((e) => e.target)
        );
        children.slice(1).forEach((target, i) => {
            if (!reaches(order, target, children[i])) order.push({ source: children[i], target });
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
