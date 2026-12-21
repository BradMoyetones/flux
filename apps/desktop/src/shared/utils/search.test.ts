import { expect, it } from 'vitest';
import { matches } from './search';

const score = (search: string, ...keywords: string[]) => matches('', search, keywords);

it('gana lo que empieza así, luego el título y luego lo de dentro', () => {
    const scores = [
        score('pet', 'Petición HTTP'),
        score('http', 'Petición HTTP'),
        score('url', 'Petición HTTP', 'Llama a una URL'),
        score('gmail', 'Petición HTTP', 'Llama a una URL'),
    ];
    expect(scores).toEqual([...scores].sort((a, b) => b - a));
    expect(new Set(scores).size).toBe(4);
    expect(scores[3]).toBe(0);
});

it('no mira acentos, mayúsculas ni el orden de las palabras', () => {
    expect(score('PETICION', 'Petición HTTP')).toBe(1);
    // «guía» también lleva «ia».
    expect(score('ajustes ia', 'IA', 'Ajustes')).toBeGreaterThan(score('ajustes ia', 'Perfil', 'Ajustes guía'));
    expect(score('ajustes gmail', 'IA', 'Ajustes')).toBe(0);
});

it('aguanta los títulos de grupo, que `Command` filtra sin palabras clave', () => {
    expect(matches('Acciones', 'ajustes')).toBe(0);
});
