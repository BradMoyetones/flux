import { describe, expect, it } from 'vitest';
import type { NodeField } from '@flux/api';
import { applyConfig } from './config';

const base = { label: '', required: false, help: null, placeholder: null, example: false, browse: null, lang: null, suggestions: [], tab: null, section: null, when: [] };
const fields: NodeField[] = [
    { ...base, key: 'method', kind: 'select', default: 'GET', retired: [], open: false, options: [{ value: 'GET', label: 'GET' }, { value: 'POST', label: 'POST' }] },
    { ...base, key: 'url', label: 'URL', kind: 'text', multiline: false, default: '', required: true },
    { ...base, key: 'body', kind: 'json', default: '', when: [{ key: 'method', values: ['POST'], negate: false, or: [] }] },
    { ...base, key: 'headers', kind: 'keyValue', files: false, default: [] },
    { ...base, key: 'token', kind: 'secret', default: '' },
    { ...base, key: 'retries', kind: 'number', min: 0, default: 0 },
    { ...base, key: 'groupName', kind: 'hidden', default: null },
];

describe('la IA solo escribe lo que el nodo admite', () => {
    it('los casos conservan su id, los nuevos reciben uno libre y ninguno puede pisar «Otro»', () => {
        const cases = [{ ...fields[0], key: 'cases', kind: 'cases', default: [] } as NodeField];
        const rows = (raw: unknown) => applyConfig(cases, {}, { cases: raw });
        expect(rows(['nuevo', { id: 1, value: 'enviado' }, 7]).config.cases).toEqual([
            { id: '2', value: 'nuevo' },
            { id: '1', value: 'enviado' },
            { id: '3', value: '7' },
        ]);
        expect(rows([{ id: 'other', value: 'x' }]).problems).toHaveLength(1);
        expect(rows([{ id: '1', value: 'x' }, { id: '1', value: 'y' }]).problems).toHaveLength(1);
    });

    it('los datos que devuelve un nodo quedan con nombres que se pueden usar en una expresión', () => {
        const shape = [{ ...fields[0], key: 'shape', kind: 'shape', default: [] } as NodeField];
        const rows = (raw: unknown) => applyConfig(shape, {}, { shape: raw });
        expect(rows([{ key: 'Teléfono fijo' }, { key: 'total', type: 'number', help: 'Con IVA' }]).config.shape).toEqual([
            { key: 'telefono_fijo', type: 'text', help: '' },
            { key: 'total', type: 'number', help: 'Con IVA' },
        ]);
        expect(rows([{ key: 'a' }, { key: 'A' }]).problems).toHaveLength(1);
        expect(rows([{ key: 'a', type: 'date' }]).problems).toHaveLength(1);
        expect(rows([null]).problems).toHaveLength(1);
    });

    it('un campo inventado o una opción que no existe no cambia nada y dice qué vale', () => {
        const current = { url: 'https://a.test' };
        const result = applyConfig(fields, current, { url: 'https://b.test', verb: 'GET', method: 'FETCH' });
        expect(result.config).toBe(current);
        expect(result.problems).toEqual([
            expect.stringContaining('"verb" is not a field of this node. Its fields are: method, url, body, headers, token, retries'),
            '"method" must be one of: GET, POST',
        ]);
        expect(applyConfig(fields, {}, { groupName: 'x' }).problems[0]).toContain('is set by Flux');
    });

    it('convierte lo que se puede y acepta expresiones en cualquier campo', () => {
        const { config, problems } = applyConfig(fields, {}, {
            method: 'POST',
            url: 'https://a.test',
            body: { nombre: '{{datos.nombre}}' },
            headers: { Accept: 'application/json' },
            retries: '2',
        });
        expect(problems).toEqual([]);
        expect(config).toEqual({
            method: 'POST',
            url: 'https://a.test',
            body: '{\n  "nombre": "{{datos.nombre}}"\n}',
            headers: [{ key: 'Accept', value: 'application/json', enabled: true }],
            retries: 2,
        });
        expect(applyConfig(fields, {}, { retries: '{{vars.intentos}}' }).config.retries).toBe('{{vars.intentos}}');
        expect(applyConfig(fields, {}, { retries: -1 }).problems).toEqual(['"retries" must be a number from 0']);
    });

    it('avisa de lo que falta, de lo que no se usa y de un secreto escrito a mano; null vuelve al valor inicial', () => {
        const { notes } = applyConfig(fields, {}, { body: '{}', token: 'abc' });
        expect(notes).toEqual([
            'Missing "url" (URL): the node will fail without it',
            '"body" is not used with this config: check which fields it depends on',
            expect.stringContaining('"token" is secret'),
        ]);
        expect(applyConfig(fields, { url: 'x', token: '{{vars.token}}' }, { token: '{{vars.otro}}' }).notes).toEqual([]);
        expect(applyConfig(fields, { url: 'x', method: 'POST' }, { method: null }).config).toEqual({ url: 'x' });
    });
});
