import { describe, expect, it } from 'vitest';
import { modelSections, providerInfo } from './providers';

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
