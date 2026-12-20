import { expect, it } from 'vitest';
import type { NodeSpec } from '@flux/api';
import { connectionProblem } from './connections';
import { mixedLoop } from './loops';

const outputs = [
    { id: 'each', label: 'Cada uno' },
    { id: 'done', label: 'Al terminar' },
];
const specs = [
    { type: 'repeat', repeats: true, outputs },
    { type: 'http', repeats: false, outputs: [] },
] as unknown as NodeSpec[];
const nodes = ['list', 'r', 'send', 'log', 'end'].map((id) => ({
    id,
    type: id === 'r' ? 'repeat' : 'http',
    data: { name: id, label: id, config: {} },
}));
const link = (source: string, target: string, sourceHandle: string | null = null) => ({ source, target, sourceHandle });

const flow = [link('list', 'r'), link('r', 'send', 'each'), link('send', 'log'), link('r', 'end', 'done')];
const problem = (...added: Parameters<typeof link>) => connectionProblem(link(...added), flow, nodes, specs);

it('lo que cuelga de «Cada uno» puede unirse entre sí, pero no con lo de fuera', () => {
    expect(mixedLoop(flow, nodes, specs)).toBeUndefined();
    expect(problem('r', 'log', 'each')).toBeUndefined();
    expect(problem('list', 'log')).toContain('«log» quedaría dentro y fuera de «r»');
    expect(problem('send', 'end')).toContain('«Al terminar»');
    expect(problem('r', 'log', 'done')).toBeDefined();
});

it('si el flujo ya estaba mal, se puede seguir conectando', () => {
    const wrong = [...flow, link('list', 'log')];
    expect(mixedLoop(wrong, nodes, specs)).toEqual({ node: 'log', repeat: 'r' });
    expect(connectionProblem(link('list', 'end'), wrong, nodes, specs)).toBeUndefined();
});
