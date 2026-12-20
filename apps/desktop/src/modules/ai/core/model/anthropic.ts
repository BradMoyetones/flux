import Anthropic from '@anthropic-ai/sdk';
import type {
    BetaContentBlockParam,
    BetaMessage,
    BetaMessageStreamParams,
    BetaMessageParam,
} from '@anthropic-ai/sdk/resources/beta/messages';
import { api } from '@flux/api';
import { ModelError, providerError } from './errors';
import type { ModelOption, ModelSession, Reply, ReplyHandlers, SessionInput, SessionOptions } from './types';

/** Los que aceptan otro modelo de reserva cuando el suyo se niega a seguir. */
const WITH_FALLBACKS = new Set([
    'claude-opus-5-5',
    'claude-opus-5',
    'claude-sonnet-5-5',
    'claude-fable-5-2',
    'claude-fable-5-1',
]);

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

export function anthropicSession({ model, system, tools, effort, history }: SessionOptions): ModelSession {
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
        thinking: { type: 'adaptive', display: 'summarized' },
        output_config: { effort: effort?.() ?? 'medium' },
        ...(WITH_FALLBACKS.has(model) && { betas: ['server-side-fallback-2026-07-01'], fallbacks: 'default' }),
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
