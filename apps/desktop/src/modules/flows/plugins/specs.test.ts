import { describe, expect, it, vi } from 'vitest';
import type { NodeField, NodeSpec } from '@flux/api';
import { accountOf, activeFields, defaultConfig, fieldChoices, fieldOfError, newConfig } from './specs';

vi.mock('@flux/api', () => ({ api: {} }));

const base = { label: '', required: false, help: null, placeholder: null, example: false, browse: null, lang: null, suggestions: [], tab: null, section: null, when: [] };
const action = {
    ...base, key: 'action', kind: 'select', default: 'send',
    options: [{ value: 'send', label: 'Enviar' }], retired: [{ value: 'old', label: 'Antigua' }], open: false,
} satisfies NodeField;

const spec = {
    type: 't', label: '', description: '', icon: '', color: '', category: { label: '', icon: '' }, summary: [],
    outputs: [], outputsFrom: null, import: null, connector: null, external: false, trigger: false, repeats: false, settings: [], version: 1,
    fields: [
        action,
        { ...base, key: 'group', kind: 'toggle', default: false },
        { ...base, key: 'groupName', kind: 'hidden', default: null },
        { ...base, key: 'to', kind: 'text', multiline: false, default: '', when: [
            { key: 'action', values: ['send'], negate: false, or: [] }, { key: 'group', values: [true], negate: true, or: [] },
        ] },
    ],
} satisfies NodeSpec;

const keys = (config: Record<string, unknown>) => activeFields(spec.fields, config).map((f) => f.key);

describe('nodo nuevo', () => {
    it('un webhook nace con su propia dirección', () => {
        const hook = { ...spec, fields: [{ ...base, key: 'token', kind: 'custom', component: 'webhook-url', default: '' }] } satisfies NodeSpec;
        const [a, b] = [newConfig(hook).token, newConfig(hook).token];
        expect(a).toMatch(/^[0-9a-f-]{36}$/);
        expect(a).not.toBe(b);
    });
});

describe('la cuenta de un nodo', () => {
    it('solo cuenta si su campo existe con esa configuración', () => {
        const http = {
            ...spec,
            connector: { id: 'oauth2', account: 'access' },
            fields: [
                { ...base, key: 'auth', kind: 'text', multiline: false, default: 'none' },
                { ...base, key: 'access', kind: 'custom', component: 'oauth2-account', default: '', when: [{ key: 'auth', values: ['oauth2'], negate: false, or: [] }] },
            ],
        } satisfies NodeSpec;
        expect(accountOf(http, { access: 'CRM' })).toBeUndefined();
        expect(accountOf(http, { auth: 'oauth2', access: 'CRM' })?.account).toBe('CRM');
        expect(newConfig(http)).toEqual({ auth: 'none', access: '' });
    });
});

describe('errores de un campo', () => {
    const fields = [{ ...base, key: 'url', label: 'URL', kind: 'text', multiline: false, default: '' }] satisfies NodeField[];
    const of = (error: string) => fieldOfError(fields, {}, error)?.key;

    it('reconoce el campo por el que no se pudo ni empezar', () => {
        expect(of('Falta «URL»')).toBe('url');
        expect(of('«URL» no es válida: «hola» debe empezar por http:// o https://')).toBe('url');
    });

    it('un fallo de la ejecución no es de ningún campo', () => {
        expect(of('El servidor respondió 500')).toBeUndefined();
        expect(of('«pedido.x» no tiene «y»')).toBeUndefined();
    });
});

describe('descripción de un nodo', () => {
    it('muestra un campo solo si se cumplen todas sus condiciones, contando los valores por defecto', () => {
        expect(keys({})).toContain('to');
        expect(keys({ group: true })).not.toContain('to');
        expect(keys({ action: 'old' })).not.toContain('to');
    });

    it('un nodo nuevo empieza con los valores por defecto', () => {
        expect(defaultConfig(spec)).toEqual({ action: 'send', group: false, to: '' });
    });

    it('una opción retirada solo aparece en los nodos que la usan', () => {
        expect(fieldChoices(action, 'send')).toHaveLength(1);
        expect(fieldChoices(action, 'old')[1].label).toBe('Antigua');
        expect(fieldChoices(action, 'rara')[1].label).toContain('ya no disponible');
    });
});
