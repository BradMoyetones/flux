import { describe, expect, it } from 'vitest';
import { landingAt, makeRoom, nextTo, placeNodes } from './layout';

const node = (id: string, x = 0, y = 0, type = 'http') => ({ id, type, position: { x, y } });
const ports = (n: { type?: string }) => (n.type === 'if' ? ['yes', 'no'] : []);

describe('colocar los nodos que añade la IA', () => {
    it('ramas de un «Si» centradas en él: Sí arriba, No abajo, en píxeles enteros', () => {
        const nodes = [node('si', 10.4, 20.6, 'if'), node('a'), node('b')];
        const edges = [
            { source: 'si', target: 'b', sourceHandle: 'no' },
            { source: 'si', target: 'a', sourceHandle: 'yes' },
        ];
        const placed = placeNodes(nodes, edges, new Set(['a', 'b']), ports);
        expect(placed.get('a')).toEqual({ x: 282, y: -49 });
        expect(placed.get('b')).toEqual({ x: 282, y: 91 });
    });

    it('una cadena nueva sigue a su padre aunque llegue en otro orden, y no mueve los demás', () => {
        const nodes = [node('c'), node('b'), node('a', 100, 50)];
        const edges = [
            { source: 'a', target: 'b' },
            { source: 'b', target: 'c' },
        ];
        const placed = placeNodes(nodes, edges, new Set(['b', 'c']), ports);
        expect(placed.get('b')).toEqual({ x: 372, y: 50 });
        expect(placed.get('c')).toEqual({ x: 644, y: 50 });
        expect(placed.has('a')).toBe(false);
    });

    it('no tapa a otro nodo y, sin padre, va debajo de todo', () => {
        const nodes = [node('a'), node('ocupado', 272, 0), node('nuevo'), node('suelto')];
        const placed = placeNodes(nodes, [{ source: 'a', target: 'nuevo' }], new Set(['nuevo', 'suelto']), ports);
        expect(placed.get('nuevo')).toEqual({ x: 272, y: 140 });
        expect(placed.get('suelto')).toEqual({ x: 0, y: 280 });
    });
});

describe('sitio para un nodo en medio de una conexión', () => {
    const at = (nodes: { id: string; position: unknown }[]) => Object.fromEntries(nodes.map((n) => [n.id, n.position]));

    it('si no cabe, ocupa el puesto del destino y lo que hay más allá avanza', () => {
        const [a, b, c, before] = [node('a'), node('b', 272), node('c', 544, 140), node('antes', 0, 300)];
        const room = makeRoom([a, b, c, before], a, b, 'left');
        expect(room.position).toEqual({ x: 272, y: 0 });
        expect(at(room.nodes)).toEqual({
            a: { x: 0, y: 0 },
            b: { x: 544, y: 0 },
            c: { x: 816, y: 140 },
            antes: { x: 0, y: 300 },
        });
    });

    it('si cabe, va a mitad de camino y no mueve nada', () => {
        const nodes = [node('a'), node('b', 600)];
        expect(makeRoom(nodes, nodes[0], nodes[1], 'left')).toEqual({ position: { x: 300, y: 0 }, nodes });
    });

    it('en una línea que baja, aparta hacia abajo', () => {
        const [a, b] = [node('a'), node('b', 0, 140)];
        const room = makeRoom([a, b], a, b, 'top');
        expect(room.position).toEqual({ x: 0, y: 140 });
        expect(at(room.nodes).b).toEqual({ x: 0, y: 280 });
    });
});

describe('nextTo', () => {
    const at = (x: number, y: number) => ({ id: `${x},${y}`, position: { x, y } });
    it('pone el nodo a ese lado', () => {
        expect(nextTo([at(0, 0)], { x: 0, y: 0 }, 'right')).toEqual({ x: 272, y: 0 });
        expect(nextTo([at(0, 0)], { x: 0, y: 0 }, 'top')).toEqual({ x: 0, y: -140 });
    });
    it('si el puesto está ocupado, el de al lado', () => {
        expect(nextTo([at(0, 0), at(272, 10)], { x: 0, y: 0 }, 'right')).toEqual({ x: 272, y: 140 });
        expect(nextTo([at(0, 0), at(0, 140)], { x: 0, y: 0 }, 'bottom')).toEqual({ x: 272, y: 140 });
    });
});

describe('landingAt', () => {
    const from = { x: 0, y: 0, width: 224, height: 60 };
    it('la línea entra por el lado que le queda de frente, justo donde se soltó', () => {
        expect(landingAt(from, { x: 400, y: 28 })).toEqual({ x: 400, y: 0 });
        expect(landingAt(from, { x: 112, y: 200 })).toEqual({ x: 0, y: 200 });
        expect(landingAt(from, { x: -50, y: 28 })).toEqual({ x: -274, y: 0 });
    });
});
