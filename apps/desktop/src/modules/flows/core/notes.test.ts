import { describe, expect, it } from 'vitest';
import type { AppNode } from './flow-document';
import {
    frameOf,
    freeSpot,
    groupMover,
    groupsOf,
    readNotes,
    regroup,
    stack,
    toAppNote,
    toCanvasNote,
    type AppNote,
    type CanvasNode,
} from './notes';

const node = (id: string, x: number, y: number) =>
    ({ id, type: 'http', position: { x, y }, measured: { width: 224, height: 60 }, data: {} }) as unknown as AppNode;
const note = (id: string, kind: 'note' | 'group', x: number, y: number, width: number, height: number) =>
    toAppNote({ id, kind, text: id, color: 'blue', position: { x, y }, width, height });
const moved = <N extends CanvasNode>(n: N, x: number, y: number, extra: object = {}): N => ({
    ...n,
    position: { x, y },
    ...extra,
});
const at = (nodes: CanvasNode[], id: string) => nodes.find((n) => n.id === id)!.position;

// Un grupo con un nodo y una nota dentro, y otro nodo a su derecha.
const group = note('g', 'group', 0, 0, 400, 300);
const all = [group, note('n', 'note', 20, 200, 100, 60), node('in', 20, 40), node('out', 500, 40)];

describe('las notas en el archivo', () => {
    it('se abren y se guardan igual; lo que no se entiende se deja fuera', () => {
        const saved = {
            id: 'a',
            kind: 'note' as const,
            text: 'Hola',
            color: 'red',
            position: { x: 1, y: 2 },
            width: 200,
            height: 80,
        };
        const broken = [
            null,
            { id: 'x', kind: 'otra' },
            { id: 'y', kind: 'note', position: { x: 'a', y: 0 } },
        ] as object[];
        expect(
            readNotes([saved, ...broken])
                .map(toAppNote)
                .map(toCanvasNote)
        ).toEqual([saved]);
        expect(readNotes([{ id: 'a', kind: 'group', position: { x: 0, y: 0 } }])[0]).toMatchObject({
            text: '',
            color: 'blue',
            width: 360,
        });
        expect(readNotes(undefined)).toEqual([]);
    });
});

describe('mover un grupo', () => {
    const drag = (move: ReturnType<typeof groupMover>, before: CanvasNode[], x: number, dragging: boolean) =>
        move(
            before,
            before.map((n) => (n.id === 'g' ? moved(n, x, 0, { dragging }) : n))
        );

    it('se lleva lo que tenía dentro al empezar, no lo que va tapando', () => {
        const move = groupMover();
        const over = drag(move, all, 490, true);
        expect([at(over, 'in'), at(over, 'n'), at(over, 'out')]).toEqual([
            { x: 510, y: 40 },
            { x: 510, y: 200 },
            { x: 500, y: 40 },
        ]);
        const further = drag(move, over, 600, false);
        expect([at(further, 'in').x, at(further, 'out').x]).toEqual([620, 500]);

        // Al volver a cogerlo ya cuenta lo que quedó dentro.
        const again = drag(move, [...further.filter((n) => n.id !== 'out'), node('out', 620, 150)], 0, false);
        expect(at(again, 'out').x).toBe(20);
    });

    it('lo que también está elegido se mueve una sola vez, y estirarlo no mueve nada', () => {
        const both = all.map((n) =>
            n.id === 'g' || n.id === 'in' ? moved(n, n.position.x + 10, n.position.y, { dragging: true }) : n
        );
        expect(at(groupMover()(all, both), 'in').x).toBe(30);
        const stretched = all.map((n) => (n.id === 'g' ? moved(n, -50, 0, { resizing: true, width: 450 }) : n));
        expect(groupMover()(all, stretched)).toBe(stretched);
    });

    it('un grupo dentro de otro va con todo lo suyo', () => {
        const nested = [
            note('g', 'group', 0, 0, 600, 400),
            note('inner', 'group', 20, 40, 300, 200),
            node('in', 40, 80),
        ];
        const after = drag(groupMover(), nested, 100, true);
        expect([at(after, 'inner').x, at(after, 'in').x]).toEqual([120, 140]);
    });
});

it('una nota nueva va debajo de lo que taparía', () => {
    const box = (x: number, y: number) => ({ x, y, width: 100, height: 50 });
    expect(freeSpot(box(0, 0), [box(50, 60), box(50, 30), box(300, 0)])).toEqual(box(0, 130));
    expect(freeSpot(box(0, 0), [box(100, 0)])).toEqual(box(0, 0));
});

describe('qué hay en cada grupo', () => {
    it('manda el más pequeño, y los grandes se dibujan debajo', () => {
        const inner = note('inner', 'group', 10, 30, 300, 100);
        const notes = [inner, group];
        const nodes = [node('in', 20, 40), node('out', 500, 40)];
        expect(Object.fromEntries(groupsOf(notes, nodes))).toEqual({ in: 'inner', inner: 'g' });
        expect(stack(notes, nodes).map((n) => n.id)).toEqual(['g', 'inner', 'in', 'out']);
        // Dos grupos iguales no pueden estar uno dentro del otro: ordenar el flujo no acabaría.
        const twins = groupsOf([note('a', 'group', 0, 0, 400, 300), note('b', 'group', 0, 0, 400, 300)], nodes);
        expect([twins.get('a'), twins.get('b')].filter(Boolean)).toHaveLength(1);
    });

    it('si se recolocan los nodos, el grupo los sigue rodeando y sus notas van con él', () => {
        const nodes = all.slice(2) as AppNode[];
        const placed = [moved(nodes[0], 1020, 540), nodes[1]];
        const [g, n] = regroup(all.slice(0, 2) as AppNote[], nodes, placed);
        expect(n.position).toEqual({ x: 1020, y: 700 });
        const frame = frameOf([
            { x: 1020, y: 540, width: 224, height: 60 },
            { x: 1020, y: 700, width: 100, height: 60 },
        ]);
        expect(toCanvasNote(g)).toMatchObject({
            position: { x: frame.x, y: frame.y },
            width: frame.width,
            height: frame.height,
        });
        // Una nota suelta se aparta de lo que le cae encima, y no si ya lo tapaba.
        const loose = note('suelta', 'note', 900, 40, 100, 60);
        expect(regroup([loose], nodes, [nodes[0], moved(nodes[1], 850, 40)])[0].position).toEqual({ x: 900, y: 120 });
        expect(regroup([loose], [node('x', 850, 40)], [node('x', 860, 40)])[0]).toBe(loose);
        // Si nada suyo se movió, se queda como la persona lo dejó.
        expect(regroup([group], nodes, [nodes[0], moved(nodes[1], 900, 900)])[0]).toBe(group);
    });
});
