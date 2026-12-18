import { describe, expect, it } from 'vitest';
import { cleanTitle, fallbackTitle } from './title';

describe('título de la conversación', () => {
    it('de respaldo: el primer mensaje en una línea y recortado', () => {
        expect(fallbackTitle('  Revisa   por qué\nfalla  ')).toBe('Revisa por qué falla');
        expect(fallbackTitle('a'.repeat(100))).toHaveLength(80);
    });

    it('del modelo: sin comillas, markdown ni punto final, y solo la primera línea', () => {
        expect(cleanTitle('"Resumen diario de ventas."')).toBe('Resumen diario de ventas');
        expect(cleanTitle('**Flujo de precios**\nOtra línea')).toBe('Flujo de precios');
        expect(cleanTitle('  \n')).toBe('');
    });
});
