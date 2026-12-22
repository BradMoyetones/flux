import { z } from 'zod';
import { errorMessage } from '@/shared/utils/error-message';
import { ModelError } from './model/errors';
import type { ModelSession, Reply, ToolCall, ToolOutcome, Usage } from './model/types';
import { ToolError, type Approval, type FieldDiff, type FlowTool, type ToolContext } from './tools';

/**
 * Una vuelta del asistente: manda lo que escribió la persona y ejecuta las herramientas que
 * pida el modelo hasta que conteste sin pedir más. No sabe nada de la interfaz: cuenta lo que
 * pasa con `emit` y pide permiso con `approve`.
 */

export type AgentEvent =
    | { type: 'text'; delta: string }
    | { type: 'thinking'; delta: string }
    /** El modelo empieza a escribir la llamada. */
    | { type: 'tool-start'; id: string; name: string }
    /** La llamada completa, ya validada. */
    | { type: 'tool-call'; id: string; name: string; title: string; input: unknown }
    | { type: 'tool-done'; id: string; ok: boolean; content: string; diff?: FieldDiff[]; denied?: boolean }
    /** Lo recibido de esta respuesta no vale: se pide de nuevo. */
    | { type: 'restart' }
    /** Lo mismo, pero después de esperar hasta `at`. */
    | { type: 'retry'; reason: string; attempt: number; of: number; at: number }
    | { type: 'usage'; usage: Usage }
    | { type: 'stopped'; reason: 'cut' | 'refused' | 'limit' };

export interface PermissionRequest {
    id: string;
    tool: string;
    approval: Approval;
}

/** Lo que necesita una vuelta, venga de donde venga el modelo. */
export interface TurnOptions {
    tools: FlowTool[];
    ctx: ToolContext;
    approve: (request: PermissionRequest) => Promise<boolean>;
    emit: (event: AgentEvent) => void;
    signal: AbortSignal;
}

export interface AgentOptions extends TurnOptions {
    session: ModelSession;
}

/** Respuestas seguidas con herramientas antes de parar: evita un bucle sin fin. */
const MAX_STEPS = 30;

/** Cuánto se espera antes de cada reintento, en segundos. El proveedor puede pedir más. */
const RETRY_AFTER = [2, 6, 15];
/** Más que esto no se espera: se le dice a la persona. */
const MAX_WAIT = 60;

/** Sin `text`, sigue donde se quedó: lo que ya hicieron las herramientas no se repite. */
export async function runTurn(text: string | undefined, options: AgentOptions): Promise<void> {
    const { session, emit, signal } = options;
    if (text !== undefined) session.push({ text });
    for (let step = 0; step < MAX_STEPS; step++) {
        const reply = await nextReply(options);
        emit({ type: 'usage', usage: reply.usage });

        if (reply.stop !== 'tools') {
            // Una llamada cortada no se ejecuta, pero necesita respuesta para seguir hablando.
            if (reply.toolCalls.length)
                session.push({
                    results: reply.toolCalls.map((c) => outcome(c, 'Not run: the response was cut off', true)),
                });
            if (reply.stop !== 'end') emit({ type: 'stopped', reason: reply.stop });
            return;
        }

        const results: ToolOutcome[] = [];
        for (const call of reply.toolCalls) {
            results.push(
                signal.aborted ? outcome(call, 'Cancelled by the person', true) : await runCall(call, options)
            );
        }
        session.push({ results });
        signal.throwIfAborted();
    }
    emit({ type: 'stopped', reason: 'limit' });
}

/** La siguiente respuesta. Lo que se arregla esperando se vuelve a pedir, y se cuenta. */
async function nextReply({ session, emit, signal }: AgentOptions): Promise<Reply> {
    for (let attempt = 0; ; attempt++) {
        try {
            return await session.next(
                {
                    text: (delta) => emit({ type: 'text', delta }),
                    thinking: (delta) => emit({ type: 'thinking', delta }),
                    toolStart: (call) => emit({ type: 'tool-start', ...call }),
                    restart: () => emit({ type: 'restart' }),
                },
                signal
            );
        } catch (error) {
            const wait = Math.max(
                RETRY_AFTER[attempt] ?? Infinity,
                (error instanceof ModelError && error.retryIn) || 0
            );
            if (signal.aborted || !(error instanceof ModelError) || !error.passing || wait > MAX_WAIT) throw error;
            emit({
                type: 'retry',
                reason: error.title,
                attempt: attempt + 1,
                of: RETRY_AFTER.length,
                at: Date.now() + wait * 1000,
            });
            await sleep(wait * 1000, signal);
        }
    }
}

const sleep = (ms: number, signal: AbortSignal) =>
    new Promise<void>((resolve, reject) => {
        const timer = setTimeout(resolve, ms);
        signal.addEventListener(
            'abort',
            () => {
                clearTimeout(timer);
                reject(signal.reason);
            },
            { once: true }
        );
    });

/** Valida, pide permiso y ejecuta una llamada, contándolo con `emit`. También la usa Claude Code. */
export async function runCall(call: ToolCall, { tools, ctx, approve, emit }: TurnOptions): Promise<ToolOutcome> {
    const fail = (content: string, denied?: boolean) => {
        emit({ type: 'tool-done', id: call.id, ok: false, content, ...(denied && { denied }) });
        return outcome(call, content, true);
    };
    const tool = tools.find((t) => t.name === call.name);
    const parsed = tool?.input.safeParse(call.input);
    if (!tool || !parsed?.success) {
        emit({ type: 'tool-call', id: call.id, name: call.name, title: call.name, input: call.input });
        if (!tool) return fail(`There is no tool "${call.name}". Use only the tools you have.`);
        // Puede venir roto o cortado: se le devuelve tal cual para que lo rehaga.
        return fail(
            JSON.stringify({ INVALID_JSON: JSON.stringify(call.input), problems: z.prettifyError(parsed!.error!) })
        );
    }

    const input = tool.masked?.(parsed.data) ?? parsed.data;
    emit({ type: 'tool-call', id: call.id, name: call.name, title: tool.title(parsed.data), input });
    try {
        const approval = await tool.approval?.(parsed.data, ctx);
        if (approval) {
            if (!(await approve({ id: call.id, tool: tool.name, approval })))
                return fail('The person did not allow it. Do not try again without asking them.', true);
            await approval.grant?.();
        }
        const result = await tool.run(parsed.data, ctx);
        const content = typeof result.content === 'string' ? result.content : JSON.stringify(result.content);
        emit({ type: 'tool-done', id: call.id, ok: true, content, ...(result.diff?.length && { diff: result.diff }) });
        return outcome(call, content, false);
    } catch (error) {
        return fail(error instanceof ToolError ? error.message : `Failed: ${errorMessage(error)}`);
    }
}

const outcome = (call: ToolCall, content: string, isError: boolean): ToolOutcome => ({ id: call.id, content, isError });
