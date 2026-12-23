import { describe, expect, it } from 'vitest';
import { fileNameOf } from './body';
import { completed, isCut } from './whole';

const CUT = 'abc… (recortado: 50000 caracteres en total)';

it('un archivo se guarda con su nombre o, si no tiene, según su tipo', () => {
    const name = (url: string, type?: string) =>
        fileNameOf({ url, headers: type ? { 'content-type': type } : {}, body: '' });
    expect(name('https://a.test/fotos/mi%20casa.png?v=2')).toBe('mi casa.png');
    expect(name('https://a.test/factura/12', 'application/pdf; q=1')).toBe('respuesta.pdf');
    expect(name('https://a.test/x', 'application/vnd.ms-excel')).toBe('respuesta.bin');
});

describe('lo recortado', () => {
    it('se reconoce entero o por dentro', () => {
        expect(isCut(CUT)).toBe(true);
        expect(isCut({ body: { pages: ['x', CUT] } })).toBe(true);
        expect(isCut({ body: 'recortado: 3 caracteres', n: null })).toBe(false);
        expect(isCut(undefined)).toBe(false);
    });

    it('se cambia por lo entero, y lo que no se conserva se queda como estaba', () => {
        const data = { input: { url: 'x' }, output: { body: CUT }, error: null };
        expect(completed(data, { output: { body: 'todo' } })).toEqual({ ...data, output: { body: 'todo' } });
        expect(completed(data, null)).toEqual(data);
    });
});
