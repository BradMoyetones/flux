import { api, type AiEffort, type AiProvider } from '@flux/api';
import { errorMessage } from '@/shared/utils/error-message';
import { EFFORTS } from '../providers';
import { ModelError, providerError } from './errors';
import type { ModelOption, ModelSession, Reply, ReplyHandlers, SessionInput, SessionOptions, ToolCall } from './types';

/**
 * Proveedores con la API de chat de OpenAI: OpenRouter, Gemini (su modo compatible), Ollama y
 * LM Studio. Solo hace falta lo que usa el asistente: texto, herramientas y uso de tokens.
 */

type Message =
    | { role: 'system' | 'user'; content: string }
    | { role: 'assistant'; content: string | null; tool_calls?: WireToolCall[] }
    | { role: 'tool'; tool_call_id: string; content: string };

interface WireToolCall {
    id: string;
    type: 'function';
    function: { name: string; arguments: string };
    /** La firma con la que Gemini reconoce lo que pensó: hay que devolverla tal cual o rechaza la petición. */
    extra_content?: unknown;
}

interface Chunk {
    choices?: {
        delta?: {
            content?: string | null;
            /** Lo que piensa, en OpenRouter y en algunos modelos locales. */
            reasoning?: string | null;
            reasoning_content?: string | null;
            /** Gemini manda lo que piensa como `content`, con esta marca. */
            extra_content?: { google?: { thought?: boolean } };
            tool_calls?: {
                /** Gemini no lo manda: cada trozo con id es otra llamada. */
                index?: number;
                id?: string;
                function?: { name?: string; arguments?: string };
                extra_content?: unknown;
            }[];
        };
        finish_reason?: string | null;
    }[];
    usage?: { prompt_tokens?: number; completion_tokens?: number } | null;
    error?: { message?: string; code?: number | string };
}

export interface Endpoint {
    provider: AiProvider;
    /** Hasta la versión, sin barra al final: `https://openrouter.ai/api/v1`. */
    base: string;
}

export function openAiSession(
    endpoint: Endpoint,
    { model, system, tools, effort, history }: SessionOptions
): ModelSession {
    const messages: Message[] = [{ role: 'system', content: system }, ...((history as Message[] | undefined) ?? [])];
    const functions = tools.map((t) => ({
        type: 'function',
        function: { name: t.name, description: t.description, parameters: t.inputSchema },
    }));

    return {
        // Sin el system: se vuelve a poner el de la versión que lo abra.
        history: () => messages.slice(1),

        push(input: SessionInput) {
            if ('results' in input) {
                for (const r of input.results) {
                    const content = r.isError ? `Error: ${r.content}` : r.content;
                    messages.push({ role: 'tool', tool_call_id: r.id, content });
                }
                return;
            }
            const last = messages.at(-1);
            if (last?.role === 'user') last.content += `\n\n${input.text}`;
            else messages.push({ role: 'user', content: input.text });
        },

        async next(handlers: ReplyHandlers, signal: AbortSignal): Promise<Reply> {
            const response = await call(endpoint, '/chat/completions', signal, {
                model,
                messages,
                tools: functions,
                stream: true,
                stream_options: { include_usage: true },
                ...thinkingParam(endpoint.provider, model, effort?.()),
            });

            let text = '';
            let finish = '';
            const usage = { input: 0, output: 0 };
            const calls: WireToolCall[] = [];
            for await (const chunk of events(response)) {
                if (chunk.error) throw providerError(Number(chunk.error.code) || 502, JSON.stringify(chunk));
                if (chunk.usage) {
                    usage.input = chunk.usage.prompt_tokens ?? 0;
                    usage.output = chunk.usage.completion_tokens ?? 0;
                }
                const choice = chunk.choices?.[0];
                if (!choice) continue;
                finish = choice.finish_reason ?? finish;
                const delta = choice.delta ?? {};
                const thought = delta.extra_content?.google?.thought;
                // Gemini envuelve lo que piensa en <thought>…</thought>, y el cierre llega ya con la respuesta.
                const content = delta.content?.replace(thought ? /^<thought>/ : /^<\/thought>/, '');
                if (content && !thought) {
                    text += content;
                    handlers.text(content);
                }
                const thinking = thought ? content : (delta.reasoning ?? delta.reasoning_content);
                if (thinking) handlers.thinking(thinking);
                for (const part of delta.tool_calls ?? []) {
                    const index = part.index ?? (part.id ? calls.length : Math.max(calls.length - 1, 0));
                    let call = calls[index];
                    if (!call) {
                        // Algunos proveedores (Gemini) no dan id a la llamada.
                        call = {
                            id: part.id || crypto.randomUUID(),
                            type: 'function',
                            function: { name: '', arguments: '' },
                        };
                        calls[index] = call;
                    }
                    call.function.name += part.function?.name ?? '';
                    call.function.arguments += part.function?.arguments ?? '';
                    if (part.extra_content) call.extra_content = part.extra_content;
                    if (part.function?.name) handlers.toolStart({ id: call.id, name: call.function.name });
                }
            }

            const wire = calls.filter(Boolean);
            messages.push({ role: 'assistant', content: text || null, ...(wire.length && { tool_calls: wire }) });
            const toolCalls: ToolCall[] = wire.map((c) => ({
                id: c.id,
                name: c.function.name,
                input: parse(c.function.arguments),
            }));
            const stop =
                finish === 'length'
                    ? 'cut'
                    : finish === 'content_filter'
                      ? 'refused'
                      : toolCalls.length
                        ? 'tools'
                        : 'end';
            return { toolCalls, stop, usage };
        },
    };
}

/** Los modelos que ofrece. Sirve también para probar la conexión. */
export async function openAiModels(endpoint: Endpoint): Promise<ModelOption[]> {
    const response = await call(endpoint, '/models', AbortSignal.timeout(15_000));
    const { data } = (await response.json()) as { data?: WireModel[] };
    return (data ?? [])
        .filter(canChat)
        .map((m) => {
            const id = m.id.replace(/^models\//, '');
            const free = m.pricing && Number(m.pricing.prompt) === 0 && Number(m.pricing.completion) === 0;
            return {
                id,
                label: m.name ?? id,
                // OpenRouter escribe en Markdown: de los enlaces queda el texto.
                description: m.description?.replace(/\[([^\]]*)\]\([^)]*\)/g, '$1'),
                context: m.context_length,
                ...(free && { free }),
                ...(m.supported_parameters?.includes('reasoning') && {
                    efforts: EFFORTS.filter((e) => (m.reasoning?.supported_efforts ?? COMMON_EFFORTS).includes(e)),
                }),
            };
        })
        .sort((a, b) => a.label.localeCompare(b.label));
}

/** Comprueba la key y el modelo con una pregunta de verdad: estar en la lista no es poder usarlo. */
export async function openAiCheck(endpoint: Endpoint, model: string): Promise<void> {
    const body = { model, messages: [{ role: 'user', content: 'Hi' }], max_tokens: 16 };
    const response = await call(endpoint, '/chat/completions', AbortSignal.timeout(60_000), body);
    await response.body?.cancel();
}

/** Cuánto piensa y si lo cuenta. Cada uno lo pide a su manera. */
function thinkingParam(provider: AiProvider, model: string, effort: AiEffort | undefined) {
    // Gemini rechaza `reasoning_effort` junto a `thinking_config`; los de antes del 3 no entienden el nivel.
    if (provider === 'gemini' && /^gemini-([3-9]|\d\d)/.test(model)) {
        const thinking_config = { include_thoughts: true, ...(effort && { thinking_level: effort }) };
        return { extra_body: { google: { thinking_config } } };
    }
    if (!effort) return {};
    if (provider === 'openrouter') return { reasoning: { effort } };
    if (provider === 'gemini') return { reasoning_effort: effort };
    return {};
}

/** Los que admite cualquier modelo que razona, si OpenRouter no dice cuáles. */
const COMMON_EFFORTS = ['low', 'medium', 'high'];

/** Lo que cuenta cada proveedor de un modelo. Solo OpenRouter da precios y parámetros. */
interface WireModel {
    id: string;
    name?: string;
    description?: string;
    context_length?: number;
    pricing?: { prompt?: string; completion?: string };
    supported_parameters?: string[];
    reasoning?: { supported_efforts?: string[] | null } | null;
}

// shortcut: por el nombre, que es lo único que dan Gemini y los locales; añadir aquí si se cuela otro tipo.
const NOT_CHAT = /embed|tts|live|transcri|decision|robotics|banana|imagen|image|veo|lyria|aqa/i;

/** El asistente necesita un modelo de chat que use herramientas. */
const canChat = (m: WireModel) =>
    !NOT_CHAT.test(m.id) && (!m.supported_parameters || m.supported_parameters.includes('tools'));

async function call(endpoint: Endpoint, path: string, signal: AbortSignal, body?: unknown): Promise<Response> {
    const response = await api.ai
        .fetchFor(endpoint.provider)(endpoint.base + path, {
            method: body ? 'POST' : 'GET',
            headers: body ? { 'content-type': 'application/json' } : {},
            body: body ? JSON.stringify(body) : undefined,
            signal,
        })
        .catch((error) => {
            throw signal.aborted ? error : new ModelError('network', errorMessage(error));
        });
    if (response.ok) return response;
    const detail = await response.text().catch(() => '');
    throw providerError(response.status, detail, response.headers.get('retry-after'));
}

/** Los datos de cada evento `data:` del stream, hasta `[DONE]`. */
async function* events(response: Response): AsyncGenerator<Chunk> {
    const reader = response.body!.pipeThrough(new TextDecoderStream()).getReader();
    let buffer = '';
    for (;;) {
        const { value, done } = await reader.read();
        if (done) return;
        buffer += value;
        const lines = buffer.split('\n');
        buffer = lines.pop() ?? '';
        for (const line of lines) {
            const data = line.startsWith('data:') ? line.slice(5).trim() : '';
            if (!data) continue;
            if (data === '[DONE]') return;
            yield JSON.parse(data) as Chunk;
        }
    }
}

/** Si no es JSON válido se deja el texto: la validación de la herramienta lo rechazará. */
function parse(text: string): unknown {
    try {
        return text ? JSON.parse(text) : {};
    } catch {
        return text;
    }
}
