import { describe, expect, it } from 'vitest';
import { connectionProblem, splitEdge } from './connections';
import type { NodeSpec } from '@flux/api';
import type { AppEdge } from './flow-document';

const nodes = ['a', 'b', 'c', 'start'].map((id) => ({ id, type: id, data: { name: id, label: id.toUpperCase(), config: {} } }));
const edges: AppEdge[] = [
    { id: '1', source: 'a', target: 'b', sourceHandle: 'yes', data: { fromSide: 'bottom', toSide: 'right' } },
    { id: '2', source: 'b', target: 'c' },
];
const outputs = [
    { id: 'yes', label: 'Sí' },
    { id: 'no', label: 'No' },
];
const problem = (source: string, target: string, sourceHandle: string | null = null, from: typeof outputs = []) => {
    const specs = [{ type: source, outputs: from }, { type: 'start', outputs: [], trigger: true }] as unknown as NodeSpec[];
    return connectionProblem({ source, target, sourceHandle }, edges, nodes, specs);
};

describe('qué conexiones se pueden hacer', () => {
    it('avisa con los nombres si el flujo daría vueltas', () => {
        expect(problem('c', 'a')).toContain('«A» ya se ejecuta antes que «C»');
    });
    it('no deja repetir una, pero sí ir al mismo nodo por otra salida', () => {
        expect(problem('a', 'b', 'yes', outputs)).toContain('ya están conectados');
        expect(problem('a', 'b', 'no', outputs)).toBeUndefined();
    });
    it('con varias salidas hay que decir cuál', () => {
        expect(problem('a', 'c', null, outputs)).toContain('«Sí» o «No»');
    });
    it('nada va antes de un disparador', () => {
        expect(problem('a', 'start')).toContain('empieza por «START»');
        expect(problem('start', 'a')).toBeUndefined();
    });
    it('un nodo no va a sí mismo, y saltarse uno vale', () => {
        expect(problem('a', 'a')).toBeDefined();
        expect(problem('a', 'c')).toBeUndefined();
    });
});

it('un nodo en medio conserva la salida y los lados elegidos', () => {
    const [first, second, rest] = splitEdge(edges, '1', 'x', 'no');
    expect(first).toMatchObject({ source: 'a', target: 'x', sourceHandle: 'yes', data: { fromSide: 'bottom' } });
    expect(first.data?.toSide).toBeUndefined();
    expect(second).toMatchObject({ source: 'x', target: 'b', sourceHandle: 'no', data: { toSide: 'right' } });
    expect(rest).toBe(edges[1]);
    // Dos conexiones nuevas: nada de la que había (elegida, señalada) se queda en una de ellas.
    expect([first.id, second.id]).not.toContain('1');
});
