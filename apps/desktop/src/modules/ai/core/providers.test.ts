import { describe, expect, it } from 'vitest';
import { chosenEffort, effortLevels, modelSections, providerInfo, visibleSections } from './providers';

const ids = (sections: ReturnType<typeof modelSections>) => sections.map((s) => [s.title, s.models.map((m) => m.id)]);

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

    it('sin recomendados, una sola lista', () => {
        const models = providerInfo('anthropic').models;
        expect(modelSections('anthropic', models)).toEqual([{ models }]);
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
        expect(effortLevels('openrouter', { id: 'a', label: 'A', reasoning: true })).toEqual(['low', 'medium', 'high']);
        expect(effortLevels('local')).toEqual([]);
    });

    it('no se envía un nivel guardado que el modelo no admite', () => {
        const config = {
            provider: 'gemini' as const,
            models: {},
            localUrl: '',
            confirmRuns: true,
            confirmEdits: false,
            effort: { gemini: 'max' as const, anthropic: 'low' as const },
        };
        expect(chosenEffort(config)).toBeUndefined();
        expect(chosenEffort({ ...config, provider: 'anthropic' })).toBe('low');
    });
});
