import { describe, expect, it } from 'vitest';
import type { AppEdge, AppNode } from './flow-document';
import { HEADER_DOT } from './sides';
import { frameOf, groupsOf, regroup, toAppNote } from './notes';
import { tidyEdges, tidyNodes, type Direction } from './tidy';

const node = (id: string, height = 60, x = 0, y = 0) =>
    ({ id, position: { x, y }, measured: { width: 224, height }, data: {} }) as unknown as AppNode;
const edge = (source: string, target: string, sourceHandle?: string) =>
    ({ id: source + target, source, target, sourceHandle }) as AppEdge;
const yesNo = ['true', 'false'].map((id) => ({ id, label: id }));
const tidy = (nodes: AppNode[], edges: AppEdge[], direction: Direction) =>
    Object.fromEntries(
        tidyNodes(nodes, edges, direction, (n) => (n.id === 'si' ? yesNo : [])).map((n) => [n.id, n.position])
    );

describe('tidyNodes', () => {
    it('una cadena queda en línea recta aunque los nodos no midan lo mismo', () => {
        const chain = [node('a', 60), node('b', 180), node('c', 32)];
        const right = tidy(chain, [edge('a', 'b'), edge('b', 'c')], 'right');
        expect([right.a.y, right.b.y, right.c.y]).toEqual([right.a.y, right.a.y, right.a.y]);
        expect(right.b.x).toBeGreaterThanOrEqual(right.a.x + 224);
        const down = tidy(chain, [edge('a', 'b'), edge('b', 'c')], 'down');
        expect([down.b.x, down.c.x]).toEqual([down.a.x, down.a.x]);
        expect(down.c.y).toBeGreaterThanOrEqual(down.b.y + 180);
    });

    it('las salidas conservan su orden, aunque las conexiones se hicieran al revés', () => {
        const edges = [edge('si', 'no', 'false'), edge('si', 'yes', 'true')];
        const nodes = [node('si'), node('no'), node('yes')];
        const right = tidy(nodes, edges, 'right');
        expect(right.yes.y).toBeLessThan(right.no.y);
        const down = tidy(nodes, edges, 'down');
        expect(down.yes.x).toBeLessThan(down.no.x);
    });

    it('nadie tapa a nadie y el flujo empieza donde estaba', () => {
        const nodes = ['si', 'b', 'c', 'd', 'solo'].map((id, i) => node(id, 40 + i * 50, 300 + i, 500 - i));
        const edges = [edge('si', 'b', 'true'), edge('si', 'c', 'false'), edge('b', 'd'), edge('c', 'd')];
        for (const direction of ['right', 'down'] as const) {
            const placed = tidy(nodes, edges, direction);
            expect(Math.min(...Object.values(placed).map((p) => p.x))).toBe(300);
            expect(Math.min(...Object.values(placed).map((p) => p.y))).toBe(496);
            for (const a of nodes)
                for (const b of nodes.filter((n) => n.id > a.id)) {
                    const [p, q] = [placed[a.id], placed[b.id]];
                    const apart =
                        Math.abs(p.x - q.x) >= 224 ||
                        (p.y < q.y ? p.y + a.measured!.height! <= q.y : q.y + b.measured!.height! <= p.y);
                    expect(apart, `${direction}: ${a.id} y ${b.id}`).toBe(true);
                }
        }
    });

    it('los nodos de un grupo quedan juntos, y en su marco no se mete nadie de fuera', () => {
        const nodes = [
            node('si'),
            node('a', 60, 300),
            node('b', 60, 600),
            node('c', 60, 300, 400),
            node('d', 60, 600, 400),
            node('fin', 60, 900),
        ];
        const edges = [
            edge('si', 'a', 'true'),
            edge('si', 'c', 'false'),
            edge('a', 'b'),
            edge('c', 'd'),
            edge('b', 'fin'),
            edge('d', 'fin'),
        ];
        const box = ({ position, measured }: AppNode) => ({
            ...position,
            width: measured!.width!,
            height: measured!.height!,
        });
        const groupOf = (id: string, ids: string[]) => {
            const { x, y, ...size } = frameOf(nodes.filter((n) => ids.includes(n.id)).map(box));
            return toAppNote({ id, kind: 'group', text: '', color: '', position: { x, y }, ...size });
        };
        const groups = [groupOf('g1', ['a', 'b']), groupOf('g2', ['c', 'd'])];
        for (const direction of ['right', 'down'] as const) {
            const placed = tidyNodes(
                nodes,
                edges,
                direction,
                (n) => (n.id === 'si' ? yesNo : []),
                groupsOf(groups, nodes)
            );
            expect(placed).toHaveLength(nodes.length);
            const frames = regroup(groups, nodes, placed);
            const apart = (p: ReturnType<typeof box>, q: ReturnType<typeof box>) =>
                p.x + p.width <= q.x || q.x + q.width <= p.x || p.y + p.height <= q.y || q.y + q.height <= p.y;
            const [g1, g2] = frames.map((f) => ({ ...f.position, width: f.width!, height: f.height! }));
            expect(apart(g1, g2), `${direction}: ${JSON.stringify([g1, g2])}`).toBe(true);
            for (const n of placed.filter((n) => ['si', 'fin', 'c', 'd'].includes(n.id)))
                expect(apart(g1, box(n)), `${direction}: ${n.id} ${JSON.stringify([g1, n.position])}`).toBe(true);
        }
        // Las salidas conservan su orden aunque solo una vaya a un grupo.
        for (const ids of [
            ['a', 'b'],
            ['c', 'd'],
        ]) {
            const placed = tidyNodes(
                nodes,
                edges,
                'right',
                (n) => (n.id === 'si' ? yesNo : []),
                groupsOf([groupOf('g', ids)], nodes)
            );
            const y = (id: string) => placed.find((n) => n.id === id)!.position.y;
            expect(y('a'), ids.join()).toBeLessThan(y('c'));
        }
    });

    it('dos nodos que piden órdenes contrarios no rompen nada', () => {
        const ports = () => yesNo;
        const nodes = ['p', 'q', 'x', 'y'].map((id) => node(id));
        const edges = [
            edge('p', 'x', 'true'),
            edge('p', 'y', 'false'),
            edge('q', 'y', 'true'),
            edge('q', 'x', 'false'),
        ];
        const placed = tidyNodes(nodes, edges, 'right', ports);
        expect(placed.every((n) => Number.isInteger(n.position.x) && Number.isInteger(n.position.y))).toBe(true);
        const same = [edge('p', 'x', 'true'), { ...edge('p', 'x', 'false'), id: 'otra' }];
        expect(tidyNodes(nodes, same, 'down', ports)).toHaveLength(4);
    });

    it('hacia abajo todas las líneas bajan; hacia la derecha se olvidan los lados elegidos', () => {
        const nodes = [node('a'), node('b', 60, 0, 124), node('c', 60, 272, 124)];
        const edges = [{ ...edge('a', 'b'), data: { fromSide: 'top' } } as AppEdge, edge('a', 'c')];
        expect(tidyEdges(edges, nodes, 'down').map((e) => e.data)).toEqual([
            undefined,
            { fromSide: 'bottom', toSide: 'top' },
        ]);
        expect(tidyEdges(edges, nodes, 'right').map((e) => e.data)).toEqual([undefined, undefined]);
    });

    it('la altura de la cabecera es la de los puntos', () => {
        const right = tidy([node('a', 2 * HEADER_DOT)], [], 'right');
        expect(right.a).toEqual({ x: 0, y: 0 });
    });
});
