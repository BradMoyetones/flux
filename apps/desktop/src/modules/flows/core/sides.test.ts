import { describe, expect, it } from 'vitest';
import { ANYWHERE, directSides, handleId, parseHandle } from './sides';

const box = (x: number, y: number) => ({ x, y, width: 224, height: 60 });

describe('los lados de una conexión', () => {
    it.each([
        ['a la derecha', box(272, 0), 'right', 'left'],
        ['a la derecha aunque esté mucho más abajo', box(272, 500), 'right', 'left'],
        ['debajo', box(40, 200), 'bottom', 'top'],
        ['detrás y debajo', box(-400, 200), 'bottom', 'top'],
        ['encima', box(40, -200), 'top', 'bottom'],
        ['detrás, a la misma altura', box(-400, 10), 'left', 'right'],
        ['encima uno de otro', box(20, 10), 'right', 'left'],
    ])('%s', (_, to, from, into) => {
        expect(directSides(box(0, 0), to)).toEqual({ from, to: into });
    });

    it('el punto de conexión guarda el lado y la salida', () => {
        expect(parseHandle(handleId('bottom', 'yes'))).toEqual({ port: 'yes', side: 'bottom' });
        expect(parseHandle(handleId('left'))).toEqual({ port: null, side: 'left' });
        expect(parseHandle(ANYWHERE)).toEqual({ port: null, side: undefined });
        expect(parseHandle(null)).toEqual({ port: null, side: undefined });
    });
});
