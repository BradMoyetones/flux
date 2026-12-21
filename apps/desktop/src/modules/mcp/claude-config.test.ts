import { describe, expect, it } from 'vitest';
import { readServerJson } from './claude-config';

describe('readServerJson', () => {
    it('lee el formato de Claude Desktop, con comillas donde hacen falta', () => {
        const text = JSON.stringify({
            mcpServers: {
                archivos: {
                    command: 'npx',
                    args: ['-y', '@modelcontextprotocol/server-filesystem', 'C:\\Users\\Ana\\Mis documentos'],
                    env: { TOKEN: 'abc' },
                },
            },
        });
        expect(readServerJson(text)).toEqual({
            name: 'archivos',
            command: 'npx -y @modelcontextprotocol/server-filesystem "C:\\Users\\Ana\\Mis documentos"',
            url: '',
            env: [{ key: 'TOKEN', value: 'abc' }],
        });
    });

    it('acepta la entrada suelta, un solo servidor o uno por dirección', () => {
        expect(readServerJson('"git": { "command": "uvx", "args": ["mcp-server-git"] },')?.command).toBe(
            'uvx mcp-server-git'
        );
        expect(readServerJson('{ "command": "node", "args": ["server.js"] }')).toMatchObject({
            name: '',
            command: 'node server.js',
        });
        expect(
            readServerJson('{ "servers": { "web": { "type": "http", "url": "https://x.dev/mcp" } } }')
        ).toMatchObject({
            name: 'web',
            url: 'https://x.dev/mcp',
            command: '',
        });
    });

    it('deja pasar lo que no es una configuración', () => {
        expect(readServerJson('npx -y algo')).toBeNull();
        expect(readServerJson('{ roto')).toBeNull();
        expect(readServerJson('{ "otra": 1 }')).toBeNull();
    });
});
