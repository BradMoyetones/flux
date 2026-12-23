import { describe, expect, it, vi } from 'vitest';
import type { NodeField, NodeSpec } from '@flux/api';
import { systemPrompt } from './prompt';

const platform = vi.hoisted(() => vi.fn(() => 'windows'));
vi.mock('@flux/api', () => ({ api: { system: { platform } } }));

const base = { label: 'Campo', required: false, help: null, placeholder: null, example: false, browse: null, lang: null, suggestions: [], tab: null, section: null, when: [] };
const fields: NodeField[] = [
    { ...base, key: 'operator', kind: 'select', default: 'equals', retired: [{ value: 'old', label: 'Viejo' }], open: false, options: [{ value: 'equals', label: 'Es igual' }] },
    { ...base, key: 'right', kind: 'text', multiline: false, default: '', required: true, when: [{ key: 'operator', values: ['empty'], negate: true, or: [] }] },
    { ...base, key: 'groupName', kind: 'hidden', default: null },
];
const spec: NodeSpec = {
    type: 'if',
    label: 'Si / si no',
    description: 'Sigue por un camino u otro.',
    version: 1,
    icon: '',
    color: '',
    category: { label: '', icon: '' },
    summary: [],
    fields,
    outputs: [{ id: 'yes', label: 'Sí' }, { id: 'no', label: 'No' }],
    outputsFrom: null,
    import: null, connector: null,
    external: false,
    trigger: false,
    repeats: false,
    settings: [],
};

describe('instrucciones del asistente', () => {
    it('describe cada nodo con sus salidas y sus campos reales, sin los internos ni las opciones retiradas', () => {
        const prompt = systemPrompt([spec]);
        expect(prompt).toContain('## if: Si / si no\nSigue por un camino u otro.\nOutputs (port): yes (Sí), no (No)');
        expect(prompt).toContain('- operator (Campo): one of "equals" (Es igual); default "equals"');
        expect(prompt).toContain('- right (Campo): text; required; only when operator is not "empty"');
        expect(prompt).not.toContain('groupName');
        expect(prompt).not.toContain('"old"');
    });

    it('nombra los atajos del sistema de la persona', () => {
        expect(systemPrompt([spec])).toContain('"Guardar" (Ctrl+S)');
        expect(systemPrompt([spec])).not.toContain('⌘');
        platform.mockReturnValue('macos');
        expect(systemPrompt([spec])).toContain('"Guardar" (⌘S)');
        platform.mockReturnValue('windows');
    });
});
