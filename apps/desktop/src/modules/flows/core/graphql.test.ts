import { describe, expect, it } from 'vitest';
import { followOperation, operationsOf } from './graphql';

describe('GraphQL', () => {
    it('lee solo las operaciones de fuera', () => {
        const text = `
            # mutation Comentada { x }
            query Uno($a: [Int!] = [1], $b: T = {mutation: "query Texto {"}) { mutation query(a: """ } query Bloque { """) { id } }
            fragment query on T { subscription }
            mutation Dos { x } { suelta }`;
        expect(operationsOf(text).map((o) => `${o.kind} ${o.name}`)).toEqual(['query Uno', 'mutation Dos']);
        expect(operationsOf('{ pedidos { id } }')).toEqual([]);
    });

    it('la elegida sigue siéndolo al cambiarle el nombre', () => {
        const text = 'query A { a } query B { b }';
        expect(followOperation(text, 'query A { a } query Bo { b }', 'B')).toBe('Bo');
        expect(followOperation(text, 'query A { a }', 'B')).toBe('B');
        expect(followOperation(text, 'query B { b } query A { a }', 'B')).toBe('B');
    });
});
