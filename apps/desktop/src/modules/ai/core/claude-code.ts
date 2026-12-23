import { api, type ClaudeCodeEvent, type ClaudeCodeModel } from '@flux/api';
import { runCall, type AgentEvent, type TurnOptions } from './agent';
import type { ModelOption, SessionOptions, ToolOutcome } from './model/types';

/**
 * Claude Code como modelo: cada mensaje es un `claude -p` y el bucle de herramientas lo lleva
 * Claude Code. Las de Flux le llegan por MCP (ver `claude_code` en Rust) y se ejecutan aquí,
 * con los mismos permisos y avisos que con cualquier otro proveedor.
 */

/** Los modelos del plan, como los enseña Claude Code: los que él deja aparte no se destacan. */
export const claudeCodeModels = async () => (await api.ai.claudeCode.models()).map(toOption);

export const toOption = (model: ClaudeCodeModel): ModelOption => ({
    id: model.value,
    label: model.displayName,
    description: model.description,
    recommended: !model.overflow,
    efforts: model.supportedEffortLevels ?? [],
});

/** Claude Code nombra así las herramientas de un servidor MCP. */
const PREFIX = 'mcp__flux__';

/** Lo que se sabe de una respuesta mientras se lee. */
export interface StreamState {
    sessionId?: string;
    /** Por qué falló, para decirlo al terminar. */
    error?: string;
    /** La conversación de `--resume` ya no existe. */
    missingSession?: boolean;
    /** Terminó con un resultado, bueno o malo. */
    done?: boolean;
    /** Lo leído de la respuesta en curso, que sale de la caché o no. */
    input: number;
    /** Ids de las llamadas que el modelo empezó, por herramienta: así se emparejan con las del puente. */
    started: Map<string, string[]>;
}

export const newStreamState = (): StreamState => ({ input: 0, started: new Map() });

/** Interpreta una línea de `--output-format stream-json` (con `--include-partial-messages`). */
export function readLine(line: string, state: StreamState, emit: (event: AgentEvent) => void): void {
    let message: any; // eslint-disable-line @typescript-eslint/no-explicit-any -- formato externo, se lee con cuidado
    try {
        message = JSON.parse(line);
    } catch {
        return;
    }
    switch (message?.type) {
        case 'system':
            if (message.subtype !== 'init') return;
            state.sessionId = message.session_id ?? state.sessionId;
            if (
                message.mcp_servers?.some(
                    (s: { name: string; status: string }) => s.name === 'flux' && s.status !== 'connected'
                )
            ) {
                state.error = 'Claude Code no pudo conectar con las herramientas de Flux. Vuelve a intentarlo.';
            }
            return;
        case 'stream_event':
            return readStreamEvent(message.event, state, emit);
        case 'assistant':
            if (typeof message.error === 'string')
                state.error = ASSISTANT_ERRORS[message.error] ?? `Claude Code: ${message.error}`;
            return;
        case 'rate_limit_event': {
            const info = message.rate_limit_info;
            if (info?.status === 'rejected') state.error = limitReached(info.resetsAt);
            return;
        }
        case 'result':
            state.done = true;
            state.sessionId = message.session_id ?? state.sessionId;
            if (message.subtype === 'error_max_turns') emit({ type: 'stopped', reason: 'limit' });
            else if (message.is_error) readFailure(String(message.result ?? ''), state);
            return;
    }
}

function readStreamEvent(event: any, state: StreamState, emit: (event: AgentEvent) => void) {
    // eslint-disable-line @typescript-eslint/no-explicit-any
    switch (event?.type) {
        case 'message_start': {
            const usage = event.message?.usage ?? {};
            state.input =
                (usage.input_tokens ?? 0) +
                (usage.cache_read_input_tokens ?? 0) +
                (usage.cache_creation_input_tokens ?? 0);
            return;
        }
        case 'message_delta':
            if (event.usage)
                emit({ type: 'usage', usage: { input: state.input, output: event.usage.output_tokens ?? 0 } });
            return;
        case 'content_block_start': {
            const block = event.content_block;
            if (block?.type !== 'tool_use') return;
            const name = String(block.name).replace(PREFIX, '');
            state.started.set(name, [...(state.started.get(name) ?? []), block.id]);
            emit({ type: 'tool-start', id: block.id, name });
            return;
        }
        case 'content_block_delta':
            if (event.delta?.type === 'text_delta') emit({ type: 'text', delta: event.delta.text });
            else if (event.delta?.type === 'thinking_delta') emit({ type: 'thinking', delta: event.delta.thinking });
            return;
    }
}

function readFailure(text: string, state: StreamState) {
    if (/no conversation found/i.test(text)) state.missingSession = true;
    else if (/prompt is too long/i.test(text))
        state.error = 'La conversación ya no cabe en el modelo. Empieza otra con «Nueva conversación».';
    else state.error ??= text || 'Claude Code no pudo terminar la respuesta.';
}

const ASSISTANT_ERRORS: Record<string, string> = {
    authentication_failed: 'Claude Code no tiene la sesión iniciada. En una terminal, ejecuta «claude auth login».',
    billing_error: 'Tu cuenta de Claude no tiene un plan o saldo activo.',
    rate_limit: 'Llegaste al límite de uso de tu plan de Claude. Espera un poco y vuelve a intentarlo.',
    overloaded: 'Claude está saturado ahora mismo. Inténtalo de nuevo en un momento.',
};

function limitReached(resetsAt?: number): string {
    const when = resetsAt
        ? ` Se libera a las ${new Date(resetsAt * 1000).toLocaleTimeString('es', { hour: '2-digit', minute: '2-digit' })}.`
        : '';
    return `Llegaste al límite de uso de tu plan de Claude.${when}`;
}

/** La llamada que el modelo empezó con ese nombre y aún no tenía pareja. */
export function takeStarted(state: StreamState, name: string): string | undefined {
    return state.started.get(name)?.shift();
}

/** Una conversación con Claude Code: recuerda su sesión para continuarla en el mensaje siguiente. */
export function claudeCodeConversation({ model, system, tools, effort, history }: SessionOptions) {
    let sessionId = (history as { sessionId?: string } | undefined)?.sessionId;
    return {
        history: () => (sessionId ? { sessionId } : undefined),
        async turn(text = 'Continue where you left off.', options: TurnOptions): Promise<void> {
            let state = await runOnce({ text, model, system, tools, effort, resume: sessionId }, options);
            // Claude Code ya no la tiene (se borró o caducó): se empieza otra con este mensaje.
            if (state.missingSession && sessionId) {
                sessionId = undefined;
                state = await runOnce({ text, model, system, tools, effort }, options);
            }
            sessionId = state.sessionId ?? sessionId;
            if (state.error) throw new Error(state.error);
        },
    };
}

async function runOnce(
    request: { text: string; resume?: string } & SessionOptions,
    options: TurnOptions
): Promise<StreamState> {
    const { signal, emit } = options;
    const id = crypto.randomUUID();
    const state = newStreamState();
    // Una herramienta tras otra, como con los demás proveedores: los permisos se piden de uno en uno.
    let queue = Promise.resolve();

    const answer = async ({ callId, name, input }: Extract<ClaudeCodeEvent, { type: 'toolCall' }>) => {
        const call = { id: takeStarted(state, name) ?? callId, name, input };
        const outcome: Pick<ToolOutcome, 'content' | 'isError'> = signal.aborted
            ? { content: 'Cancelled by the person', isError: true }
            : await runCall(call, options);
        await api.ai.claudeCode.toolResult(id, callId, outcome.content, outcome.isError);
    };
    const onEvent = (event: ClaudeCodeEvent) => {
        if (event.type === 'line') {
            readLine(event.text, state, emit);
            // Sin las herramientas de Flux, o sin plan, no tiene sentido seguir.
            if (state.error && !state.done) void api.ai.claudeCode.stop(id);
        } else {
            queue = queue.then(() => answer(event)).catch(console.error);
        }
    };
    const abort = () => void api.ai.claudeCode.stop(id);
    signal.addEventListener('abort', abort, { once: true });
    try {
        const exit = await api.ai.claudeCode.run(
            {
                id,
                prompt: request.text,
                system: request.system,
                model: request.model,
                effort: request.effort?.(),
                resume: request.resume,
                tools: request.tools,
            },
            onEvent
        );
        signal.throwIfAborted();
        if (!state.done && !state.error) {
            const reason = exit.stderr.trim().split('\n').pop();
            state.error = reason
                ? `Claude Code: ${reason}`
                : `Claude Code se cerró sin responder (código ${exit.code ?? '?'}).`;
        }
        return state;
    } finally {
        signal.removeEventListener('abort', abort);
    }
}
