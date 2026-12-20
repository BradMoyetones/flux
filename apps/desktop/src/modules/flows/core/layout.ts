import type { NodeSpec } from '@flux/api';
import { nodeOutputs } from './outputs';
import { directSides, HEADER_DOT, type Box, type Side } from './sides';
import type { FlowStoreApi } from './use-flow-store';

interface XY {
    x: number;
    y: number;
}

interface LayoutNode {
    id: string;
    type?: string;
    position: XY;
}

interface LayoutEdge {
    source: string;
    target: string;
    sourceHandle?: string | null;
}

/** De una columna a la siguiente y de una fila a la siguiente. */
const COLUMN = 272;
const ROW = 140;
/** Lo que ocupa un nodo, más o menos: dos nodos más cerca que esto se tapan. */
export const WIDTH = 224;
const HEIGHT = 110;

/**
 * Coloca los nodos `moving` a la derecha de quien los alimenta: las salidas de un nodo se reparten
 * centradas en él (en un «Si», «Sí» arriba y «No» abajo) y nadie tapa a otro. Los demás no se mueven.
 * Devuelve las posiciones nuevas, en píxeles enteros.
 */
export function placeNodes(
    nodes: LayoutNode[],
    edges: LayoutEdge[],
    moving: ReadonlySet<string>,
    portsOf: (node: LayoutNode) => (string | null)[]
): Map<string, XY> {
    const byId = new Map(nodes.map((n) => [n.id, n]));
    const placed = new Map(nodes.filter((n) => !moving.has(n.id)).map((n) => [n.id, n.position]));
    const result = new Map<string, XY>();

    for (const id of topological(nodes, edges, moving)) {
        const incoming = edges.filter((e) => e.target === id && placed.has(e.source));
        const position = incoming.length
            ? besideParent(incoming, edges, placed, (source) => portsOf(byId.get(source)!))
            : belowAll([...placed.values()]);
        while ([...placed.values()].some((p) => overlaps(p, position))) position.y += ROW;
        const rounded = { x: Math.round(position.x), y: Math.round(position.y) };
        placed.set(id, rounded);
        result.set(id, rounded);
    }
    return result;
}

/** Recoloca esos nodos del flujo con `placeNodes`. */
export function arrangeNodes(flow: FlowStoreApi, ids: string[], specs: NodeSpec[]) {
    if (!ids.length) return;
    const { nodes, edges } = flow.getState();
    const byId = new Map(nodes.map((n) => [n.id, nodeOutputs(specs, n).map((o) => o.id)]));
    const positions = placeNodes(nodes, edges, new Set(ids), (node) => byId.get(node.id) ?? []);
    flow.setState({ nodes: nodes.map((n) => (positions.has(n.id) ? { ...n, position: positions.get(n.id)! } : n)) });
}

/** Hacia dónde avanza una línea que entra por ese lado. */
const AHEAD: Record<Side, XY> = {
    left: { x: 1, y: 0 },
    top: { x: 0, y: 1 },
    right: { x: -1, y: 0 },
    bottom: { x: 0, y: -1 },
};

/**
 * Sitio para un nodo en medio de una conexión: a mitad de camino si cabe; si no, donde estaba el
 * destino, y él y todo lo que hay más allá avanzan un puesto. Así nadie tapa a nadie.
 */
export function makeRoom<N extends LayoutNode>(
    nodes: N[],
    source: N,
    target: N,
    toSide: Side
): { position: XY; nodes: N[] } {
    const middle = {
        x: Math.round((source.position.x + target.position.x) / 2),
        y: Math.round((source.position.y + target.position.y) / 2),
    };
    if (!nodes.some((n) => overlaps(n.position, middle))) return { position: middle, nodes };

    const ahead = AHEAD[toSide];
    const along = (p: XY) => p.x * ahead.x + p.y * ahead.y;
    return {
        position: target.position,
        nodes: nodes.map((n) =>
            n.id === source.id || along(n.position) < along(target.position)
                ? n
                : { ...n, position: { x: n.position.x + ahead.x * COLUMN, y: n.position.y + ahead.y * ROW } }
        ),
    };
}

/** El puesto libre más cercano hacia ese lado de un nodo: si está ocupado, el de al lado. */
export function nextTo(nodes: LayoutNode[], from: XY, side: Side): XY {
    const upright = side === 'top' || side === 'bottom';
    const away = side === 'right' || side === 'bottom' ? 1 : -1;
    const position = { x: from.x + (upright ? 0 : away * COLUMN), y: from.y + (upright ? away * ROW : 0) };
    while (nodes.some((n) => overlaps(n.position, position))) {
        if (upright) position.x += COLUMN;
        else position.y += ROW;
    }
    return position;
}

/** Dónde queda un nodo para que una línea que sale de `from` le entre justo en ese punto. */
export function landingAt(from: Box, point: XY): XY {
    const { to } = directSides(from, { ...point, width: 0, height: 0 });
    return {
        x: point.x - (to === 'left' ? 0 : to === 'right' ? WIDTH : WIDTH / 2),
        y: point.y - (to === 'top' ? 0 : to === 'bottom' ? HEIGHT : HEADER_DOT),
    };
}

const overlaps = (a: XY, b: XY) => Math.abs(a.x - b.x) < WIDTH && Math.abs(a.y - b.y) < HEIGHT;

/** Primero los que no dependen de otro que también se mueve. */
function topological(nodes: LayoutNode[], edges: LayoutEdge[], moving: ReadonlySet<string>): string[] {
    const pending = nodes.filter((n) => moving.has(n.id)).map((n) => n.id);
    const order: string[] = [];
    while (pending.length) {
        const ready = pending.findIndex((id) =>
            edges.every((e) => e.target !== id || !pending.includes(e.source) || e.source === id)
        );
        // Con un ciclo nadie está listo: se sigue por el primero.
        order.push(...pending.splice(Math.max(ready, 0), 1));
    }
    return order;
}

/**
 * Una columna a la derecha del padre más a la derecha. La fila sale del primer padre: cada una de sus
 * salidas aparta al menos un hueco y los hijos se centran en él.
 */
function besideParent(
    incoming: LayoutEdge[],
    edges: LayoutEdge[],
    placed: Map<string, XY>,
    portsOf: (source: string) => (string | null)[]
): XY {
    const x = Math.max(...incoming.map((e) => placed.get(e.source)!.x)) + COLUMN;
    const anchor = incoming[0];
    const parent = placed.get(anchor.source)!;
    const out = edges.filter((e) => e.source === anchor.source);
    const ports = portsOf(anchor.source);
    const slots = ports.length
        ? ports.flatMap((port) => {
              const children = out.filter((e) => (e.sourceHandle ?? null) === port);
              return children.length ? children : [undefined];
          })
        : out;
    const index = slots.indexOf(anchor);
    return { x, y: parent.y + (index - (slots.length - 1) / 2) * ROW };
}

/** Sin nadie que lo alimente: en la primera columna, debajo de todo. */
function belowAll(positions: XY[]): XY {
    if (!positions.length) return { x: 0, y: 0 };
    return { x: Math.min(...positions.map((p) => p.x)), y: Math.max(...positions.map((p) => p.y)) + ROW };
}
