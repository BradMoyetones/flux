import { expect, test } from 'vitest';
import { readClientFile } from './client-file';

test('solo vale el archivo de una app de escritorio', () => {
    const client = { client_id: 'x.apps.googleusercontent.com', client_secret: 's' };
    expect(readClientFile(JSON.stringify({ installed: client }))).toEqual({ id: client.client_id, secret: 's' });
    expect(() => readClientFile(JSON.stringify({ web: client }))).toThrow('escritorio');
    for (const other of ['', 'null', '[]', '{"installed":{"client_id":"x"}}']) {
        expect(() => readClientFile(other)).toThrow('no es el de un cliente');
    }
});
