import { describe, expect, it } from 'vitest';
import { whoUses } from './connector';

const use = (name: string, ...accounts: string[]) => ({ name, path: `/ws/${name}.flux`, accounts });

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
