import type { AiConfig, AiProvider } from '@flux/api';
import type { ModelOption } from './model/types';

export interface ProviderInfo {
    id: AiProvider;
    label: string;
    description: string;
    recommended?: boolean;
    /** Dónde se crea la key. Sin él, no necesita key. */
    keyUrl?: string;
    keyPlaceholder?: string;
    /** Los que se ofrecen sin preguntar. Vacío: se piden al proveedor. */
    models: ModelOption[];
}

export const PROVIDERS: ProviderInfo[] = [
    {
        id: 'anthropic',
        label: 'Anthropic',
        description: 'Claude. Es el que mejor maneja las herramientas del editor.',
        recommended: true,
        keyUrl: 'https://platform.claude.com/settings/keys',
        keyPlaceholder: 'sk-ant-…',
        models: [
            { id: 'claude-opus-5-5', label: 'Claude Opus 5.5', context: 1_000_000 },
            { id: 'claude-sonnet-5-5', label: 'Claude Sonnet 5.5', context: 1_000_000 },
            { id: 'claude-haiku-5-5', label: 'Claude Haiku 5.5', context: 1_000_000 },
        ],
    },
    {
        id: 'openrouter',
        label: 'OpenRouter',
        description: 'Cientos de modelos con una sola key.',
        keyUrl: 'https://openrouter.ai/settings/keys',
        keyPlaceholder: 'sk-or-…',
        models: [],
    },
    {
        id: 'gemini',
        label: 'Google Gemini',
        description: 'Los modelos de Google, con una key de AI Studio.',
        keyUrl: 'https://aistudio.google.com/apikey',
        keyPlaceholder: 'AIza…',
        models: [],
    },
    {
        id: 'local',
        label: 'En tu equipo',
        description: 'Ollama o LM Studio. La conversación no sale de tu equipo.',
        models: [],
    },
];

export const LOCAL_SERVERS = [
    { label: 'Ollama', url: 'http://localhost:11434/v1' },
    { label: 'LM Studio', url: 'http://localhost:1234/v1' },
];

export function providerInfo(id: AiProvider): ProviderInfo {
    return PROVIDERS.find((p) => p.id === id) ?? PROVIDERS[0];
}

/** El modelo elegido o, si no hay, el primero que se ofrece. */
export function chosenModel(config: AiConfig): string | undefined {
    return config.models[config.provider] || providerInfo(config.provider).models[0]?.id;
}
