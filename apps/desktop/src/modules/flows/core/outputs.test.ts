import { describe, expect, it, vi } from 'vitest';
import type { NodeSpec } from '@flux/api';
import { configureNode, freeCaseId, outputsOf } from './outputs';

const spec = { type: 'switch', outputs: [{ id: 'other', label: 'Otro' }], outputsFrom: 'cases' } as unknown as NodeSpec;
const rows = (...values: string[]) => values.map((value, i) => ({ id: String(i + 1), value }));

describe('salidas de un nodo', () => {
    it('cada caso es una salida, luego «Otro» y al final «Si falla»', () => {
        const data = { config: { cases: rows('nuevo', ' ') }, settings: { onError: 'branch' } };
        expect(outputsOf(spec, data).map((o) => o.label)).toEqual(['nuevo', 'Caso 2', 'Otro', 'Si falla']);
        expect(outputsOf(undefined)).toEqual([{ id: null, label: '' }]);
        expect(freeCaseId([])).toBe('1');
        expect(freeCaseId([{ id: '4', value: '' }, { id: '2', value: '' }])).toBe('5');
    });

    it('cambiar el valor de un caso conserva su conexión; quitar el caso la quita', () => {
        const edges = ['1', '2', 'other'].map((sourceHandle) => ({ id: sourceHandle, source: 'n', target: 't', sourceHandle }));
        const data = { name: 'n', label: '', config: { cases: rows('a', 'b') } };
        const state = { nodes: [{ id: 'n', type: 'switch', data }], edges, updateNode: vi.fn(), setEdges: vi.fn(), beginStep: () => () => {} };
        const flow = { getState: () => state } as never;

        configureNode(flow, [spec], 'n', { config: { cases: rows('a', 'cambiado') } });
        expect(state.setEdges).not.toHaveBeenCalled();
        configureNode(flow, [spec], 'n', { config: { cases: rows('a') } });
        expect(state.setEdges).toHaveBeenCalledWith([edges[0], edges[2]]);
    });
});
