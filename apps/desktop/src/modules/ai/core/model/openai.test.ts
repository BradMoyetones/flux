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

const delta = (...tools: object[]) => ({ choices: [{ delta: { tool_calls: tools } }] });
const handlers = { text() {}, thinking() {}, toolStart() {}, restart() {} };

const session = () =>
    openAiSession(
        { provider: 'gemini', base: 'https://gemini.test' },
        { model: 'gemini-3', system: 'hola', tools: [] }
    );
const { signal } = new AbortController();

it('separa lo que piensa Gemini de lo que responde, y no lo guarda', async () => {
    const thought = { google: { thought: true } };
    chunks = [
        { choices: [{ delta: { content: '<thought>Sumo ', extra_content: thought } }] },
        { choices: [{ delta: { content: 'las horas', extra_content: thought } }] },
        { choices: [{ delta: { content: '</thought>A las 12' } }] },
        { choices: [{ delta: { content: ':50' } }] },
    ];
    sent.length = 0;
    const heard = { text: '', thinking: '' };
    const chat = session();
    chat.push({ text: '¿a qué hora llega?' });
    await chat.next({ ...handlers, text: (t) => (heard.text += t), thinking: (t) => (heard.thinking += t) }, signal);
    expect(heard).toEqual({ text: 'A las 12:50', thinking: 'Sumo las horas' });
    expect(chat.history()).toContainEqual({ role: 'assistant', content: 'A las 12:50' });
    expect(sent[0]).toMatchObject({ extra_body: { google: { thinking_config: { include_thoughts: true } } } });
});

it('junta las llamadas aunque Gemini no las numere', async () => {
    chunks = [
        delta({ id: 'a', function: { name: 'getFlow', arguments: '{}' } }),
        delta(
            { id: 'b', function: { name: 'addNode', arguments: '{"x"' } },
            { id: 'c', function: { name: 'runNode', arguments: '{}' } }
        ),
    ];
    const { toolCalls, stop } = await session().next(handlers, signal);
    expect(toolCalls.map((c) => [c.id, c.name])).toEqual([
        ['a', 'getFlow'],
        ['b', 'addNode'],
        ['c', 'runNode'],
    ]);
    expect(stop).toBe('tools');
});

it('devuelve a Gemini la firma de la llamada, aunque los argumentos lleguen en trozos', async () => {
    const extra_content = { google: { thought_signature: 'firma' } };
    chunks = [
        delta({ index: 0, id: 'a', function: { name: 'getFlow', arguments: '{"x"' }, extra_content }),
        delta({ index: 0, function: { arguments: ':1}' } }),
    ];
    sent.length = 0;
    const chat = session();
    chat.push({ text: 'mira el flujo' });
    const reply = await chat.next(handlers, signal);
    expect(reply.toolCalls).toEqual([{ id: 'a', name: 'getFlow', input: { x: 1 } }]);

    chat.push({ results: [{ id: 'a', content: 'listo', isError: false }] });
    await chat.next(handlers, signal);
    expect(sent[1].messages[2]).toEqual({
        role: 'assistant',
        content: null,
        tool_calls: [{ id: 'a', type: 'function', function: { name: 'getFlow', arguments: '{"x":1}' }, extra_content }],
    });
});
