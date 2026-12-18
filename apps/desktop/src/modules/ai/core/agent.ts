import { z } from 'zod';
import { errorMessage } from '@/shared/utils/error-message';
import type { ModelSession, ToolCall, ToolOutcome, Usage } from './model/types';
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
    | { type: 'usage'; usage: Usage }
    | { type: 'stopped'; reason: 'cut' | 'refused' | 'limit' };

export interface PermissionRequest {
    id: string;
    tool: string;
    approval: Approval;
}

export interface AgentOptions {
    session: ModelSession;
    tools: FlowTool[];
    ctx: ToolContext;
    approve: (request: PermissionRequest) => Promise<boolean>;
    emit: (event: AgentEvent) => void;
    signal: AbortSignal;
}

/** Respuestas seguidas con herramientas antes de parar: evita un bucle sin fin. */
const MAX_STEPS = 30;

export async function runTurn(text: string, options: AgentOptions): Promise<void> {
    const { session, emit, signal } = options;
    session.push({ text });
    for (let step = 0; step < MAX_STEPS; step++) {
        const reply = await session.next(
            {
                text: (delta) => emit({ type: 'text', delta }),
                thinking: (delta) => emit({ type: 'thinking', delta }),
                toolStart: (call) => emit({ type: 'tool-start', ...call }),
                restart: () => emit({ type: 'restart' }),
            },
            signal
        );
        emit({ type: 'usage', usage: reply.usage });

        if (reply.stop !== 'tools') {
            // Una llamada cortada no se ejecuta, pero necesita respuesta para seguir hablando.
            if (reply.toolCalls.length) session.push({ results: reply.toolCalls.map((c) => outcome(c, 'No se ejecutó: la respuesta se cortó', true)) });
            if (reply.stop !== 'end') emit({ type: 'stopped', reason: reply.stop });
            return;
        }

        const results: ToolOutcome[] = [];
        for (const call of reply.toolCalls) {
            results.push(signal.aborted ? outcome(call, 'Cancelado por la persona', true) : await runCall(call, options));
        }
        session.push({ results });
        signal.throwIfAborted();
    }
    emit({ type: 'stopped', reason: 'limit' });
}

async function runCall(call: ToolCall, { tools, ctx, approve, emit }: AgentOptions): Promise<ToolOutcome> {
    const fail = (content: string, denied?: boolean) => {
        emit({ type: 'tool-done', id: call.id, ok: false, content, ...(denied && { denied }) });
        return outcome(call, content, true);
    };
    const tool = tools.find((t) => t.name === call.name);
    const parsed = tool?.input.safeParse(call.input);
    if (!tool || !parsed?.success) {
        emit({ type: 'tool-call', id: call.id, name: call.name, title: call.name, input: call.input });
        if (!tool) return fail(`No existe la herramienta «${call.name}». Usa solo las que tienes.`);
        // Puede venir roto o cortado: se le devuelve tal cual para que lo rehaga.
        return fail(JSON.stringify({ INVALID_JSON: JSON.stringify(call.input), problems: z.prettifyError(parsed!.error!) }));
    }

    emit({ type: 'tool-call', id: call.id, name: call.name, title: tool.title(parsed.data), input: parsed.data });
    try {
        const approval = tool.approval?.(parsed.data, ctx);
        if (approval && !(await approve({ id: call.id, tool: tool.name, approval }))) {
            return fail('La persona no dio permiso. No lo intentes otra vez sin preguntarle.', true);
        }
        const result = await tool.run(parsed.data, ctx);
        const content = typeof result.content === 'string' ? result.content : JSON.stringify(result.content);
        emit({ type: 'tool-done', id: call.id, ok: true, content, ...(result.diff?.length && { diff: result.diff }) });
        return outcome(call, content, false);
    } catch (error) {
        return fail(error instanceof ToolError ? error.message : `Falló: ${errorMessage(error)}`);
    }
}

const outcome = (call: ToolCall, content: string, isError: boolean): ToolOutcome => ({ id: call.id, content, isError });
