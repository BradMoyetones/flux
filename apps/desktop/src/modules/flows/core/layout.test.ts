import { describe, expect, it } from 'vitest';
import { placeNodes } from './layout';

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
