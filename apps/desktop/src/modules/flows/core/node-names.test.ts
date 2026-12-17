import { describe, expect, it } from 'vitest';
import { nodeNameError, renameReferences, uniqueNodeName } from './node-names';
import type { AppNode } from './use-flow-store';

const node = (id: string, name: string) => ({ id, position: { x: 0, y: 0 }, data: { name, label: '', config: {} } }) as AppNode;

describe('nombres de nodo', () => {
    it('tras borrar un nodo no repite el nombre de otro', () => {
        expect(uniqueNodeName('http', [])).toBe('http_1');
        expect(uniqueNodeName('http', [node('b', 'http_2')])).toBe('http_1');
        expect(uniqueNodeName('http', [node('a', 'http_1'), node('b', 'http_2')])).toBe('http_3');
    });

    it('rechaza nombres vacíos, reservados o repetidos', () => {
        const nodes = [node('a', 'login'), node('b', 'consulta')];
        expect(nodeNameError('login', 'a', nodes)).toBeUndefined();
        expect(nodeNameError('login', 'b', nodes)).toContain('login');
        expect(nodeNameError('vars', 'b', nodes)).toBeDefined();
        expect(nodeNameError('', 'b', nodes)).toBeDefined();
    });

    it('renombrar actualiza solo las referencias a ese nodo', () => {
        const config = { a: '{{http_1.data.x}} {{ http_1 }} {{http_10.x}} http_1.x', b: { c: ['{{http_1.y}}', 3] } };
        expect(renameReferences(config, 'http_1', 'login')).toEqual({
            a: '{{login.data.x}} {{ login }} {{http_10.x}} http_1.x', b: { c: ['{{login.y}}', 3] },
        });
    });
});
