import { describe, expect, it } from 'vitest';
import type { AppEdge, AppNode, AppNodeData } from '../../core/flow-document';
import { suggestions } from './expression-language';
import moments from './globals.json';
import { GLOBALS, preview, upstreamNodes, type ExpressionScope } from './scope';

const scope: ExpressionScope = {
    nodes: [
        { id: '1', name: 'consulta', label: 'Consulta', output: { total: 42, lista: [{ id: 7 }], texto: 'hola', nada: null } },
        { id: '2', name: 'web', label: 'Web', output: { body: { pedidos: 3 } } },
        { id: '3', name: 'lento', label: 'Lento', output: undefined },
    ],
    variables: [
        { key: 'clave', value: 'abc', secret: false },
        { key: 'token', value: '', secret: true },
    ],
    inputs: [{ key: 'nombre', type: 'text', default: 'Ana' }],
};

describe('preview', () => {
    it('has nothing to say about plain text', () => {
        expect(preview('Hola', scope)).toBeNull();
    });

    it('fills expressions like the engine does', () => {
        expect(preview('Hay {{consulta.total}} y {{ consulta.data.lista.0.id }}', scope)).toEqual({
            kind: 'value',
            text: 'Hay 42 y 7',
        });
        expect(preview('{{vars.clave}}{{custom.clave}}', scope)).toEqual({ kind: 'value', text: 'abcabc' });
        expect(preview('[{{consulta.nada}}]', scope)).toEqual({ kind: 'value', text: '[]' });
    });

    it('keeps the type of a lone expression', () => {
        expect(preview('{{consulta.lista}}', scope)).toEqual({ kind: 'value', text: '[\n  {\n    "id": 7\n  }\n]' });
    });

    it('explains what is missing with the engine words', () => {
        expect(preview('{{consulta.falta}}', scope)).toEqual({
            kind: 'error',
            text: '«consulta» no tiene «falta». Tiene: total, lista, texto, nada',
        });
        expect(preview('{{consulta.lista.id}}', scope)?.text).toBe(
            '«consulta.lista» no tiene «id». Es una lista de 1: se elige uno por su posición, desde 0'
        );
        expect(preview('{{web.data.pedidos}}', scope)?.text).toBe('«web» no tiene «pedidos». Está en «body.pedidos»');
        expect(preview('{{otro.total}}', scope)?.kind).toBe('error');
    });

    it('waits for nodes that have not run and for flow inputs', () => {
        expect(preview('{{lento.x}}', scope)?.kind).toBe('pending');
        expect(preview('{{input.nombre}}', scope)?.kind).toBe('pending');
        expect(preview('{{input.nombr}}', scope)?.kind).toBe('error');
    });

    it('hides secrets', () => {
        expect(preview('{{vars.token}}', scope)?.text).toBe('••••••');
    });

    // `interpolate.rs` comprueba el mismo archivo: una variable que falte en un lado hace fallar la prueba.
    it.each(moments)('knows every global of the engine ($at)', ({ at, values }) => {
        expect(GLOBALS.map((g) => g.key).sort()).toEqual(Object.keys(values).sort());
        for (const [key, value] of Object.entries(values)) {
            const shown = preview(`{{global.${key}}}`, scope, new Date(at));
            expect(shown).toEqual({ kind: 'value', text: value ?? expect.stringMatching(/^\d+$/) });
        }
        expect(preview('{{global.nada}}', scope)?.kind).toBe('error');
    });

    it('suggests everything that can be read', () => {
        expect(suggestions([], scope).map((s) => s.key)).toEqual(['consulta', 'web', 'lento', 'input', 'vars', 'global']);
        expect(suggestions(['input'], scope)).toEqual([{ key: 'nombre', detail: 'Ana', inner: false }]);
        expect(suggestions(['global'], scope)).toHaveLength(GLOBALS.length);
    });
});

describe('what a node reads depends on where it hangs', () => {
    const read = (type: string, data: Partial<AppNodeData>, sourceHandle: string | null, expression: string) => {
        const nodes = [
            { id: 'a', type, data: { name: 'nodo', label: 'Nodo', config: {}, ...data } },
            { id: 'b', type: 'http', data: { name: 'otro', label: 'Otro', config: {} } },
        ] as AppNode[];
        const edges = [{ id: 'e', source: 'a', target: 'b', sourceHandle }] as AppEdge[];
        const from: ExpressionScope = { nodes: upstreamNodes(nodes, edges, 'b'), variables: [], inputs: [] };
        return { ...preview(expression, from)!, keys: suggestions(['nodo'], from).map((s) => s.key) };
    };
    const round = { item: 'uno', index: 0, number: 1, total: 2 };
    const ended = { total: 2, results: [1, 2], errors: [] };

    it('inside a repetition, the round; after it, the results', () => {
        expect(read('repeat', { output: round }, 'each', '{{nodo.item}}')).toMatchObject({ kind: 'value', text: 'uno' });
        expect(read('repeat', { output: ended }, 'each', '{{nodo.item}}')).toMatchObject({ kind: 'pending' });
        expect(read('repeat', { output: ended }, 'each', '').keys).toEqual(['item', 'number', 'index', 'total']);
        expect(read('repeat', { output: ended }, 'done', '{{nodo.results.0}}')).toMatchObject({ kind: 'value', text: '1' });
        expect(read('repeat', { output: round }, 'done', '{{nodo.results}}')).toMatchObject({ kind: 'pending' });
        expect(read('repeat', { output: round }, 'done', '').keys).toEqual(['results', 'errors', 'total']);
    });

    it('a tool reads what the agent fills in; what comes after, its answer', () => {
        expect(read('agent', { output: { text: 'listo' } }, 'each', '{{nodo.telefono}}')).toMatchObject({ kind: 'pending' });
        expect(read('agent', { output: { text: 'listo' } }, 'done', '{{nodo.text}}').text).toBe('listo');
        expect(read('agent', { output: { text: 'listo' } }, 'done', '{{nodo.telefono}}').kind).toBe('error');
    });

    it('a node that lets the flow go on says why it failed', () => {
        const settings = { onError: 'continue' };
        expect(read('http', { settings, output: { ok: 1 } }, null, '[{{nodo.error}}]')).toMatchObject({ kind: 'value', text: '[]' });
        expect(read('http', { settings, error: 'sin red' }, null, '{{nodo.error}}').text).toBe('sin red');
        expect(read('http', { settings }, null, '{{nodo.error}}').kind).toBe('pending');
        expect(read('http', { output: { ok: 1 } }, null, '{{nodo.error}}').kind).toBe('error');
    });

    it('a result shortened to be shown is not taken for the real one', () => {
        const output = '{"lista": [… (recortado: 90000 caracteres en total)';
        expect(read('http', { output }, null, '{{nodo.lista}}').kind).toBe('pending');
    });
});
