import { describe, expect, it } from 'vitest';
import { whoUses, wordsFor } from './connector';

const use = (name: string, ...accounts: string[]) => ({ name, path: `/ws/${name}.flux`, accounts });

describe('wordsFor', () => {
    it('concuerda con lo que se conecta', () => {
        expect(wordsFor().missing).toBe('Esta cuenta no está conectada aquí: elige otra o conéctala');
        const server = wordsFor({ one: 'servidor', many: 'servidores', masculine: true });
        expect(server.several).toBe('Puedes tener varios y elegir uno en cada nodo.');
        expect([server.Many, server.connect, server.none]).toEqual(['Servidores', 'Conectar un servidor', 'Ninguno conectado']);
        expect(whoUses([{ name: 'a', path: '', accounts: ['x'] }], 'x', true)).toBe('El flujo «a» lo usa y dejará de funcionar.');
    });
});

describe('whoUses', () => {
    it('nombra solo los flujos que usan esa cuenta', () => {
        const users = [use('a', 'trabajo'), use('b', 'personal', 'trabajo'), use('c', 'personal')];
        expect(whoUses(users, 'trabajo')).toBe('Los flujos «a», «b» la usan y dejarán de funcionar.');
        expect(whoUses(users, 'otra')).toBe('');
    });

    it('resume cuando son muchos', () => {
        const users = ['a', 'b', 'c', 'd', 'e'].map((name) => use(name, 'x'));
        expect(whoUses(users, 'x')).toBe('Los flujos «a», «b», «c» y 2 más la usan y dejarán de funcionar.');
    });
});
