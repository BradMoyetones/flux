import { expect, it } from 'vitest';
import type { Workflow } from '@flux/api';
import { buildWorkflow, docToState, snapshotOf, workflowToDoc } from './flow-document';

const workflow = (edge: object): Workflow => ({
    id: 'w',
    name: 'Ventas',
    trigger: { type: 'manual' },
    nodes: [{ id: 'a', name: 'a', type: 'http', label: 'A', config: {}, position: { x: 0, y: 0 } }],
    edges: [{ id: 'e', source: 'a', target: 'a', ...edge }],
});
const opened = (edge: object) => docToState(workflowToDoc(workflow(edge)));

it('el lado elegido se abre y se guarda; uno que no existe se ignora', () => {
    const state = opened({ fromSide: 'bottom', toSide: 'diagonal' });
    expect(state.edges[0].data).toEqual({ fromSide: 'bottom' });
    const [saved] = buildWorkflow({ ...state, workflowId: 'w' }, undefined).edges;
    expect(saved).toMatchObject({ fromSide: 'bottom' });
    expect(saved.toSide).toBeUndefined();
});

// Un borrador guarda la huella del archivo: si cambiara al actualizar Flux, se perderían esos cambios.
it('sin lados elegidos, la huella es la de las versiones anteriores', () => {
    expect(snapshotOf(opened({ fromSide: null }))).toBe(
        '{"name":"Ventas","description":"","trigger":{"type":"manual"},"nodes":[{"id":"a","type":"http","name":"a","label":"A","config":{},"settings":{},"position":{"x":0,"y":0}}],"edges":[{"id":"e","source":"a","target":"a","sourceHandle":null,"targetHandle":null}]}'
    );
});
