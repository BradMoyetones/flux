import { describe, expect, it, vi } from 'vitest';
import { z } from 'zod';
import { runTurn, type AgentEvent } from './agent';
import { ModelError } from './model/errors';
import type { ModelSession, Reply, SessionInput } from './model/types';
import { defineTool, ToolError, type ToolContext } from './tools/types';

vi.mock('@flux/api', () => ({ api: {} }));

/** Un modelo de mentira que responde lo que se le diga, en orden. */
function fakeSession(replies: ((Reply & { say?: string }) | Error)[]) {
    const pushed: SessionInput[] = [];
    const session: ModelSession = {
        push: (input) => void pushed.push(input),
        history: () => pushed,
        next: async (handlers) => {
            const reply = replies.shift()!;
            if (reply instanceof Error) throw reply;
            if (reply.say) handlers.text(reply.say);
            return reply;
        },
    };
    return { session, pushed };
}

const usage = { input: 10, output: 5 };
const call = (id: string, name: string, input: unknown) => ({ id, name, input });

const rename = defineTool({
    name: 'rename',
    description: '',
    input: z.object({ to: z.string() }),
    approval: () => ({ kind: 'edit' }),
    title: ({ to }) => `Renombrar a ${to}`,
    doing: 'Renombrando',
    run: ({ to }) => {
        if (to === 'x') throw new ToolError('Nombre no válido');
        return { content: { ok: true }, diff: [{ key: 'name', field: 'Nombre', before: 'a', after: to }] };
    },
});

function run(replies: ((Reply & { say?: string }) | Error)[], approve = async () => true) {
    const { session, pushed } = fakeSession(replies);
    const events: AgentEvent[] = [];
    const done = runTurn('cámbialo', {
        session,
        tools: [rename],
        ctx: {} as ToolContext,
        approve: vi.fn(approve),
        emit: (e) => void events.push(e),
        signal: new AbortController().signal,
    });
    return { done, events, pushed };
}

describe('una vuelta del asistente', () => {
    it('ejecuta lo que pide el modelo, le devuelve los resultados y termina cuando contesta sin pedir más', async () => {
        const { done, events, pushed } = run([
            { toolCalls: [call('1', 'rename', { to: 'b' }), call('2', 'rename', { to: 'x' }), call('3', 'rename', { to: 7 })], stop: 'tools', usage },
            { toolCalls: [], stop: 'end', usage, say: 'Listo' },
        ]);
        await done;

        expect(pushed[0]).toEqual({ text: 'cámbialo' });
        const results = (pushed[1] as { results: { id: string; isError: boolean; content: string }[] }).results;
        expect(results.map((r) => [r.id, r.isError])).toEqual([['1', false], ['2', true], ['3', true]]);
        expect(results[1].content).toBe('Nombre no válido');
        expect(JSON.parse(results[2].content)).toMatchObject({ INVALID_JSON: '{"to":7}' });
        expect(events).toContainEqual({ type: 'tool-call', id: '1', name: 'rename', title: 'Renombrar a b', input: { to: 'b' } });
        expect(events).toContainEqual({ type: 'tool-done', id: '1', ok: true, content: '{"ok":true}', diff: [{ key: 'name', field: 'Nombre', before: 'a', after: 'b' }] });
        expect(events.slice(-2)).toEqual([{ type: 'text', delta: 'Listo' }, { type: 'usage', usage }]);
    });

    it('sin permiso no ejecuta y se lo dice al modelo', async () => {
        const { done, events, pushed } = run(
            [{ toolCalls: [call('1', 'rename', { to: 'b' })], stop: 'tools', usage }, { toolCalls: [], stop: 'end', usage }],
            async () => false
        );
        await done;
        expect(events).toContainEqual(expect.objectContaining({ type: 'tool-done', id: '1', ok: false, denied: true }));
        expect(pushed[1]).toMatchObject({ results: [{ id: '1', isError: true }] });
    });

    it('una respuesta cortada no ejecuta sus llamadas, pero las contesta para poder seguir hablando', async () => {
        const { done, events, pushed } = run([{ toolCalls: [call('1', 'rename', { to: 'b' })], stop: 'cut', usage }]);
        await done;
        expect(events).not.toContainEqual(expect.objectContaining({ type: 'tool-call' }));
        expect(pushed[1]).toMatchObject({ results: [{ id: '1', isError: true }] });
        expect(events.at(-1)).toEqual({ type: 'stopped', reason: 'cut' });
    });

    it('vuelve a pedir lo que se arregla esperando, y se rinde con lo demás', async () => {
        vi.useFakeTimers();
        const end = { toolCalls: [], stop: 'end' as const, usage, say: 'Listo' };
        const { done, events, pushed } = run([new ModelError('busy'), new ModelError('limit', '', 9), end]);
        await vi.advanceTimersByTimeAsync(2000 + 9000);
        await done;
        vi.useRealTimers();
        expect(events.map((e) => e.type)).toEqual(['retry', 'retry', 'text', 'usage']);
        expect(pushed).toEqual([{ text: 'cámbialo' }]);

        // Esperar una hora no es reintentar, y una key mala no se arregla sola.
        await expect(run([new ModelError('limit', '', 3600)]).done).rejects.toMatchObject({ kind: 'limit' });
        await expect(run([new ModelError('key')]).done).rejects.toMatchObject({ kind: 'key' });
    });
});
