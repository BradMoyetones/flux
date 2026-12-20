import { describe, expect, it } from 'vitest';
import { freeInputKey, inputProblem, toInputKey } from './inputs';

describe('datos de entrada', () => {
    it('un número se comprueba como lo lee el motor; una expresión, al ejecutar', () => {
        const total = { key: 'total', type: 'number' as const };
        for (const ok of ['0', '-3.5', ' 7 ', '1e3', 12, '{{vars.total}}']) expect(inputProblem(total, ok)).toBeUndefined();
        for (const bad of ['', undefined, '1,5', '.5', '007', '0x10', 'tres']) expect(inputProblem(total, bad)).toBeTruthy();
        expect(inputProblem({ key: 'nota', type: 'text' }, '')).toBeUndefined();
    });

    it('la clave siempre se puede escribir en una expresión y no se repite', () => {
        expect(toInputKey(' Código Postal ')).toBe('codigo_postal');
        expect(freeInputKey([{ key: 'dato_1', type: 'text' }])).toBe('dato_2');
    });
});
