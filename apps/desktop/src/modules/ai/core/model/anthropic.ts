import Anthropic from '@anthropic-ai/sdk';
import type {
    BetaContentBlockParam,
    BetaMessage,
    BetaMessageStreamParams,
    BetaMessageParam,
} from '@anthropic-ai/sdk/resources/beta/messages';
import type { BetaModelInfo } from '@anthropic-ai/sdk/resources/beta/models';
import { api } from '@flux/api';
import { EFFORTS } from '../providers';
import { ModelError, providerError } from './errors';
import type { ModelOption, ModelSession, Reply, ReplyHandlers, SessionInput, SessionOptions } from './types';

/** Que otro modelo responda si el elegido se niega. También hace que la lista diga cuáles lo admiten. */
const FALLBACK_BETA = 'server-side-fallback-2026-07-01';

/** Seguidos, por respuesta: una conexión cortada o un JSON roto se piden otra vez. */
const RETRIES = 2;

function client() {
    // La key la pone Rust (`api.ai.fetchFor`): aquí solo hace falta que el SDK no se queje.
    return new Anthropic({
        apiKey: 'flux',
        fetch: api.ai.fetchFor('anthropic'),
        dangerouslyAllowBrowser: true,
        // Los reintentos los lleva `runTurn`, que los cuenta en el chat.
        maxRetries: 0,
    });
}

export function anthropicSession({ model, system, tools, effort, fallback, history }: SessionOptions): ModelSession {
    const anthropic = client();
    const messages: BetaMessageParam[] = [...((history as BetaMessageParam[] | undefined) ?? [])];
    const params = (): BetaMessageStreamParams => ({
        model,
        max_tokens: 32000,
        // Lo que no cambia va delante, para que se lea de la caché.
        system: [{ type: 'text', text: system }],
        tools: tools.map((tool) => ({
            name: tool.name,
            description: tool.description,
            input_schema: tool.inputSchema as { type: 'object' },
            eager_input_streaming: true,
        })),
        cache_control: { type: 'ephemeral' },
        messages,
        thinking: {
            type: 'adaptive',
            display: 'summarized',
            // Un chat reabierto con otra versión de Flux lleva otras instrucciones, y lo pensado con las
            // de antes ya no vale: se descarta eso en vez de rechazar la conversación entera.
            block_binding: { prefix_mismatch_behavior: 'drop_block' },
        },
        output_config: { effort: effort?.() ?? 'medium' },
        betas: ['thinking-binding-controls-2026-08-01', ...(fallback?.() ? [FALLBACK_BETA] : [])],
        ...(fallback?.() && { fallbacks: 'default' }),
    });

    return {
        history: () => messages,

        push(input: SessionInput) {
            const content: BetaContentBlockParam[] =
                'text' in input
                    ? [{ type: 'text', text: input.text }]
                    : input.results.map((r) => ({
                          type: 'tool_result',
                          tool_use_id: r.id,
                          content: r.content,
                          is_error: r.isError,
                      }));
            const last = messages.at(-1);
            if (last?.role === 'user' && Array.isArray(last.content)) last.content.push(...content);
            else messages.push({ role: 'user', content });
        },

        async next(handlers: ReplyHandlers, signal: AbortSignal): Promise<Reply> {
            for (let attempt = 0; ; attempt++) {
                try {
                    const message = await streamOnce(anthropic, params(), handlers, signal);
                    // Tal cual llega: el razonamiento solo vale si vuelve sin tocar.
                    messages.push({ role: 'assistant', content: message.content });
                    return toReply(message);
                } catch (error) {
                    if (signal.aborted || error instanceof Anthropic.APIError || attempt >= RETRIES)
                        throw friendly(error);
                    handlers.restart();
                }
            }
        },
    };
}

async function streamOnce(
    anthropic: Anthropic,
    params: BetaMessageStreamParams,
    handlers: ReplyHandlers,
    signal: AbortSignal
): Promise<BetaMessage> {
    const stream = anthropic.beta.messages.stream(params, { signal });
    for await (const event of stream) {
        if (event.type === 'content_block_start' && event.content_block.type === 'tool_use') {
            handlers.toolStart({ id: event.content_block.id, name: event.content_block.name });
        } else if (event.type === 'content_block_delta') {
            if (event.delta.type === 'text_delta') handlers.text(event.delta.text);
            else if (event.delta.type === 'thinking_delta') handlers.thinking(event.delta.thinking);
        }
    }
    return stream.finalMessage();
}

function toReply(message: BetaMessage): Reply {
    const toolCalls = message.content.flatMap((block) =>
        block.type === 'tool_use' ? [{ id: block.id, name: block.name, input: block.input }] : []
    );
    const { usage } = message;
    const input = usage.input_tokens + (usage.cache_read_input_tokens ?? 0) + (usage.cache_creation_input_tokens ?? 0);
    const stop =
        message.stop_reason === 'refusal'
            ? 'refused'
            : message.stop_reason === 'max_tokens'
              ? 'cut'
              : toolCalls.length
                ? 'tools'
                : 'end';
    return { toolCalls, stop, usage: { input, output: usage.output_tokens } };
}

/** Los modelos que puede usar esta clave, los más nuevos primero. */
export async function anthropicModels(): Promise<ModelOption[]> {
    try {
        const models: BetaModelInfo[] = [];
        for await (const model of client().beta.models.list({ limit: 1000, betas: [FALLBACK_BETA] }))
            models.push(model);
        return modelOptions(models);
    } catch (error) {
        throw friendly(error);
    }
}

/** Solo los que piensan como pide `anthropicSession`. Se destaca el más nuevo de cada familia. */
export function modelOptions(models: BetaModelInfo[]): ModelOption[] {
    const lines = new Set<string>();
    return models
        .filter((m) => m.capabilities?.thinking.types.adaptive.supported !== false)
        .map((m) => {
            const recommended = m.lifecycle === 'active' && !!m.line && !lines.has(m.line);
            if (recommended) lines.add(m.line!);
            const effort = m.capabilities?.effort;
            return {
                id: m.id,
                label: m.display_name,
                context: m.max_input_tokens ?? undefined,
                output: m.max_tokens ?? undefined,
                recommended,
                efforts: effort && EFFORTS.filter((level) => effort[level]?.supported),
                fallback: !!m.allowed_fallback_models?.length,
            };
        });
}

/** El modelo, si la key funciona. Sirve para probar la conexión. */
export async function anthropicModel(id: string): Promise<ModelOption> {
    const info = await client()
        .models.retrieve(id)
        .catch((error) => {
            throw friendly(error);
        });
    return { id: info.id, label: info.display_name, context: info.max_input_tokens ?? undefined };
}

/** Los fallos de la API, con el mismo texto que los del resto de proveedores. */
function friendly(error: unknown): unknown {
    if (error instanceof Anthropic.APIUserAbortError || !(error instanceof Anthropic.APIError)) return error;
    return error.status
        ? providerError(error.status, JSON.stringify(error.error ?? ''), error.headers?.get('retry-after'))
        : new ModelError('network', error.message);
}
