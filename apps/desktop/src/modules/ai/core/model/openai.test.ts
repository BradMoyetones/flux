import { expect, it, vi } from 'vitest';
import { openAiSession } from './openai';

const sent: { messages: unknown[] }[] = [];
let chunks: unknown[] = [];

vi.mock('@flux/api', () => ({
    api: {
        ai: {
            fetchFor: () => async (_url: string, init: { body: string }) => {
                sent.push(JSON.parse(init.body));
                return new Response(chunks.map((c) => `data: ${JSON.stringify(c)}\n\n`).join('') + 'data: [DONE]\n\n');
            },
        },
    },
}));

const delta = (tool: object) => ({ choices: [{ delta: { tool_calls: [{ index: 0, ...tool }] } }] });
const handlers = { text() {}, thinking() {}, toolStart() {}, restart() {} };

it('devuelve a Gemini la firma de la llamada, aunque los argumentos lleguen en trozos', async () => {
    const extra_content = { google: { thought_signature: 'firma' } };
    chunks = [
        delta({ id: 'a', function: { name: 'getFlow', arguments: '{"x"' }, extra_content }),
        delta({ function: { arguments: ':1}' } }),
    ];
    const session = openAiSession(
        { provider: 'gemini', base: 'https://gemini.test' },
        { model: 'gemini-3', system: 'hola', tools: [] }
    );
    const signal = new AbortController().signal;

    session.push({ text: 'mira el flujo' });
    const reply = await session.next(handlers, signal);
    expect(reply.toolCalls).toEqual([{ id: 'a', name: 'getFlow', input: { x: 1 } }]);

    session.push({ results: [{ id: 'a', content: 'listo', isError: false }] });
    await session.next(handlers, signal);
    expect(sent[1].messages[2]).toEqual({
        role: 'assistant',
        content: null,
        tool_calls: [{ id: 'a', type: 'function', function: { name: 'getFlow', arguments: '{"x":1}' }, extra_content }],
    });
});
