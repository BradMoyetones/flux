import { describe, expect, it } from 'vitest';
import {
    alternativeModel,
    chosenEffort,
    effortLevels,
    modelDetail,
    modelSections,
    providerInfo,
    visibleSections,
} from './providers';

const ids = (sections: ReturnType<typeof modelSections>) => sections.map((s) => [s.title, s.models.map((m) => m.id)]);

const CLAUDE = [
    { id: 'claude-sonnet-5-6', label: 'Claude Sonnet 5.6', recommended: true },
    { id: 'claude-opus-5-6', label: 'Claude Opus 5.6', recommended: true },
    { id: 'claude-opus-5-5', label: 'Claude Opus 5.5' },
];

describe('modelSections', () => {
    it('pone los recomendados que existen, luego los gratis y luego el resto', () => {
        const models = [
            { id: 'z-ai/glm-5.3:free', label: 'Z.ai: GLM 5.3 (free)', free: true },
            { id: 'otro/gratis:free', label: 'Otro (free)', free: true },
            { id: 'otro/de-pago', label: 'Otro de pago' },
        ];
        expect(ids(modelSections('openrouter', models))).toEqual([
            ['Recomendados', ['z-ai/glm-5.3:free']],
            ['Gratis', ['otro/gratis:free']],
            ['Todos los modelos', ['otro/de-pago']],
        ]);
    });

    it('sin la lista del proveedor, ofrece todos los recomendados', () => {
        const [section] = modelSections('gemini', []);
        expect(section.models.map((m) => m.id)).toEqual(providerInfo('gemini').suggested.map((m) => m.id));
    });

    it('sube también los que destaca el proveedor, sin repetir el nuestro', () => {
        expect(ids(modelSections('anthropic', CLAUDE))).toEqual([
            ['Recomendados', ['claude-opus-5-6', 'claude-sonnet-5-6']],
            ['Todos los modelos', ['claude-opus-5-5']],
        ]);
    });

    it('sin recomendados, una sola lista', () => {
        const models = [{ id: 'llama', label: 'llama' }];
        expect(modelSections('local', models)).toEqual([{ models }]);
    });
});

describe('visibleSections', () => {
    const sections = [
        { title: 'Recomendados', models: [{ id: 'a/uno', label: 'Uno' }] },
        {
            title: 'Todos los modelos',
            models: [
                { id: 'b/dos', label: 'Dos' },
                { id: 'b/tres', label: 'Tres' },
            ],
        },
    ];

    it('pinta como mucho el límite, empezando por los recomendados, y cuenta los que faltan', () => {
        const { sections: shown, hidden } = visibleSections(sections, '', 2);
        expect(ids(shown)).toEqual([
            ['Recomendados', ['a/uno']],
            ['Todos los modelos', ['b/dos']],
        ]);
        expect(hidden).toBe(1);
    });

    it('busca por nombre o id, con todas las palabras', () => {
        expect(ids(visibleSections(sections, 'b/ TRES').sections)).toEqual([['Todos los modelos', ['b/tres']]]);
    });
});

describe('esfuerzo', () => {
    it('solo se ofrece con los modelos que lo admiten', () => {
        expect(effortLevels('claudeCode')).toContain('max');
        expect(effortLevels('openrouter', { id: 'a', label: 'A' })).toEqual([]);
        expect(effortLevels('openrouter', { id: 'a', label: 'A', efforts: ['low'] })).toEqual(['low']);
        expect(effortLevels('local')).toEqual([]);
    });

    it('no se envía un nivel guardado que el modelo no admite', () => {
        const config = {
            provider: 'gemini' as const,
            models: {},
            localUrl: '',
            mode: 'manual' as const,
            effort: { gemini: 'max' as const, anthropic: 'low' as const },
        };
        expect(chosenEffort(config)).toBeUndefined();
        expect(chosenEffort({ ...config, provider: 'anthropic' })).toBe('low');
    });
});

it('si el elegido falla, propone otro de los destacados', () => {
    const config = { provider: 'anthropic' as const, models: {}, effort: {}, localUrl: '', mode: 'manual' as const };
    expect(alternativeModel(config, CLAUDE, [], false)?.id).toBe('claude-sonnet-5-6');
    expect(alternativeModel(config, CLAUDE, ['claude-sonnet-5-6'], false)).toBeUndefined();
});

it('de un modelo cuenta lo que diga el proveedor y, si no dice nada, cuánto le cabe', () => {
    const model = { id: 'a', label: 'A', context: 200_000, output: 64_000 };
    expect(modelDetail(model).replace(/\s/g, ' ')).toBe('Contexto de 200 mil · respuesta de 64 mil');
    expect(modelDetail({ ...model, description: 'Rápido' })).toBe('Rápido');
    expect(modelDetail({ id: 'a', label: 'A' })).toBe('');
});
