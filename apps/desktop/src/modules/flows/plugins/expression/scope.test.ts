import { describe, expect, it } from 'vitest';
import { preview, type ExpressionScope } from './scope';

const scope: ExpressionScope = {
    nodes: [
        { name: 'consulta', label: 'Consulta', output: { total: 42, lista: [{ id: 7 }], texto: 'hola', nada: null } },
        { name: 'web', label: 'Web', output: { body: { pedidos: 3 } } },
        { name: 'lento', label: 'Lento', output: undefined },
    ],
    variables: [
        { key: 'clave', value: 'abc', secret: false },
        { key: 'token', value: '', secret: true },
    ],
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
    });

    it('hides secrets and knows the globals', () => {
        expect(preview('{{vars.token}}', scope)?.text).toBe('••••••');
        expect(preview('{{global.date}}', scope, new Date(2026, 0, 5, 9, 3, 1))?.text).toBe('2026-01-05');
        expect(preview('{{global.time_pm}}', scope, new Date(2026, 0, 5, 0, 7))?.text).toBe('12:07 AM');
        expect(preview('{{global.nada}}', scope)?.kind).toBe('error');
    });
});
