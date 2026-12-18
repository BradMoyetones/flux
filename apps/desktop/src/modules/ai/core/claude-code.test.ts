import { describe, expect, it } from 'vitest';
import type { AgentEvent } from './agent';
import { newStreamState, readLine, takeStarted } from './claude-code';

function read(lines: object[]) {
    const state = newStreamState();
    const events: AgentEvent[] = [];
    for (const line of lines) readLine(JSON.stringify(line), state, (event) => events.push(event));
    return { state, events };
}

const stream = (event: object) => ({ type: 'stream_event', event });

describe('readLine', () => {
    it('convierte la respuesta en texto, llamadas y uso, y guarda la sesión', () => {
        const { state, events } = read([
            { type: 'system', subtype: 'init', session_id: 's1', mcp_servers: [{ name: 'flux', status: 'connected' }] },
            stream({ type: 'message_start', message: { usage: { input_tokens: 10, cache_read_input_tokens: 90 } } }),
            stream({ type: 'content_block_delta', delta: { type: 'text_delta', text: 'Voy a mirar.' } }),
            stream({
                type: 'content_block_start',
                content_block: { type: 'tool_use', id: 'tu1', name: 'mcp__flux__get_flow' },
            }),
            stream({ type: 'message_delta', usage: { output_tokens: 7 } }),
            { type: 'result', subtype: 'success', is_error: false, session_id: 's1' },
        ]);
        expect(events).toEqual([
            { type: 'text', delta: 'Voy a mirar.' },
            { type: 'tool-start', id: 'tu1', name: 'get_flow' },
            { type: 'usage', usage: { input: 100, output: 7 } },
        ]);
        expect(state).toMatchObject({ sessionId: 's1', done: true });
        expect(state.error).toBeUndefined();
        // La llamada que llega por el puente se empareja con la que empezó el modelo, una sola vez.
        expect(takeStarted(state, 'get_flow')).toBe('tu1');
        expect(takeStarted(state, 'get_flow')).toBeUndefined();
    });

    it('explica cuándo se llega al límite del plan', () => {
        const { state } = read([
            { type: 'rate_limit_event', rate_limit_info: { status: 'rejected', resetsAt: 1_800_000_000 } },
        ]);
        expect(state.error).toMatch(/límite de uso de tu plan.*Se libera a las/);
    });

    it('distingue una sesión que ya no existe de otros fallos', () => {
        const missing = read([
            { type: 'result', is_error: true, result: 'No conversation found with session ID: x' },
        ]).state;
        expect(missing.missingSession).toBe(true);
        expect(missing.error).toBeUndefined();
        expect(read([{ type: 'result', is_error: true, result: 'Algo salió mal' }]).state.error).toBe('Algo salió mal');
    });

    it('avisa si Claude Code no pudo conectar con las herramientas de Flux', () => {
        const { state } = read([
            { type: 'system', subtype: 'init', mcp_servers: [{ name: 'flux', status: 'failed' }] },
        ]);
        expect(state.error).toMatch(/no pudo conectar/);
    });

    it('ignora lo que no es JSON', () => {
        const state = newStreamState();
        readLine('aviso suelto', state, () => {});
        expect(state.error).toBeUndefined();
    });
});
