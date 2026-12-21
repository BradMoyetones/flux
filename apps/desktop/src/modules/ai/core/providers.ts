import type { AiConfig, AiEffort, AiProvider } from '@flux/api';
import type { ModelOption } from './model/types';

export interface ProviderInfo {
    id: AiProvider;
    label: string;
    description: string;
    recommended?: boolean;
    /** Dónde se crea la clave. Sin él, no necesita. */
    keyUrl?: string;
    keyPlaceholder?: string;
    /** Los que se ofrecen sin preguntar. Vacío: se piden al proveedor. */
    models: ModelOption[];
    /** Los que van arriba en la lista; el primero, si no se elige otro. */
    suggested: Suggested[];
    /** Lo que conviene saber al elegir modelo. */
    hint?: string;
}

/** Un modelo que recomendamos, con por qué. */
export interface Suggested extends ModelOption {
    note: string;
}

export interface ModelSection {
    title?: string;
    models: (ModelOption & { note?: string })[];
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
        suggested: [],
    },
    {
        id: 'claudeCode',
        label: 'Claude Code',
        description: 'Tu suscripción de Claude, a través de Claude Code instalado en este equipo. Sin clave.',
        // Los alias de Claude Code: siempre apuntan al último de cada familia.
        models: [
            { id: 'default', label: 'El que use Claude Code' },
            { id: 'opus', label: 'Opus' },
            { id: 'sonnet', label: 'Sonnet' },
            { id: 'haiku', label: 'Haiku' },
        ],
        suggested: [],
        hint: 'Cuenta para el límite de uso de tu plan, como Claude Code en la terminal. Aquí solo usa las herramientas de Flux: no lee ni cambia tus archivos.',
    },
    {
        id: 'openrouter',
        label: 'OpenRouter',
        description: 'Cientos de modelos con una sola clave.',
        keyUrl: 'https://openrouter.ai/settings/keys',
        keyPlaceholder: 'sk-or-…',
        models: [],
        // Los gratis se miraron en su catálogo el 18-12-2026: cambian a menudo.
        suggested: [
            { id: 'z-ai/glm-5.3:free', label: 'GLM 5.3', note: 'Gratis', free: true },
            { id: 'nvidia/nemotron-3-ultra-550b-a55b:free', label: 'Nemotron 3 Ultra', note: 'Gratis', free: true },
            { id: 'nvidia/nemotron-3.5-super-vl:free', label: 'Nemotron 3.5 Super', note: 'Gratis', free: true },
            { id: 'google/gemma-4-31b-it:free', label: 'Gemma 4 31B', note: 'Gratis', free: true },
            { id: 'anthropic/claude-sonnet-5.5', label: 'Claude Sonnet 5.5', note: 'De pago · el mejor con el editor' },
        ],
        hint: 'Los gratis tienen un límite de 50 peticiones al día (1.000 si alguna vez compraste 10 US$ de saldo). Cada paso del asistente es una petición.',
    },
    {
        id: 'gemini',
        label: 'Google Gemini',
        description: 'Los modelos de Google, con una clave de AI Studio.',
        keyUrl: 'https://aistudio.google.com/apikey',
        keyPlaceholder: 'AIza…',
        models: [],
        // Según su página de precios a 18-12-2026: los Gemini 4 Carbon y Neon no tienen nivel gratis.
        suggested: [
            { id: 'gemini-4-hydrogen', label: 'Gemini 4 Hydrogen', note: 'Gratis con límite', free: true },
            { id: 'gemini-3.8-flash', label: 'Gemini 3.8 Flash', note: 'Gratis con límite', free: true },
            { id: 'gemini-3.5-flash-lite', label: 'Gemini 3.5 Flash-Lite', note: 'Gratis · el más ligero', free: true },
            { id: 'gemini-4-carbon', label: 'Gemini 4 Carbon', note: 'De pago · el más capaz' },
        ],
        hint: 'El nivel gratis tiene un límite diario por modelo; lo ves en AI Studio. Cada paso del asistente es una petición.',
    },
    {
        id: 'local',
        label: 'En tu equipo',
        description: 'Ollama o LM Studio. La conversación no sale de tu equipo.',
        models: [],
        suggested: [],
    },
];

export const LOCAL_SERVERS = [
    { label: 'Ollama', url: 'http://localhost:11434/v1' },
    { label: 'LM Studio', url: 'http://localhost:1234/v1' },
];

export function providerInfo(id: AiProvider): ProviderInfo {
    return PROVIDERS.find((p) => p.id === id) ?? PROVIDERS[0];
}

/** El modelo elegido o, si no hay, el primero que se ofrece o se recomienda. */
export function chosenModel(config: AiConfig): string | undefined {
    const info = providerInfo(config.provider);
    return config.models[config.provider] || info.models[0]?.id || info.suggested[0]?.id;
}

/**
 * Con qué otro modelo seguir si el elegido no puede. No se sale de lo gratis si el que falló lo era
 * o si el problema es que pide saldo. `skip`: los que ya fallaron.
 */
export function alternativeModel(
    config: AiConfig,
    models: ModelOption[],
    skip: string[],
    needsFree: boolean
): ModelOption | undefined {
    const current = chosenModel(config);
    const { suggested, models: fixed } = providerInfo(config.provider);
    const pool: ModelOption[] = suggested.length ? suggested : fixed;
    const free = needsFree || pool.find((m) => m.id === current)?.free;
    const live = (id: string) => !models.length || models.some((m) => m.id === id);
    return pool.find((m) => m.id !== current && !skip.includes(m.id) && live(m.id) && (!free || m.free));
}

/**
 * La lista del selector: los recomendados arriba, luego los gratis y luego el resto. Un
 * recomendado que el proveedor ya no tiene no sale; si la lista no llegó, salen todos.
 */
export function modelSections(provider: AiProvider, models: ModelOption[]): ModelSection[] {
    const { suggested } = providerInfo(provider);
    if (!suggested.length) return [{ models }];
    const live = new Map(models.map((m) => [m.id, m]));
    const picks = suggested.filter((s) => !models.length || live.has(s.id)).map((s) => ({ ...live.get(s.id), ...s }));
    const rest = models.filter((m) => !picks.some((p) => p.id === m.id));
    return [
        { title: 'Recomendados', models: picks },
        { title: 'Gratis', models: rest.filter((m) => m.free) },
        { title: 'Todos los modelos', models: rest.filter((m) => !m.free) },
    ].filter((section) => section.models.length);
}

/**
 * Lo que se pinta de la lista: lo que coincide con la búsqueda y, como mucho, `limit` modelos.
 * OpenRouter tiene cientos; pintarlos todos de golpe hace pesado abrir el selector.
 */
export function visibleSections(
    sections: ModelSection[],
    query: string,
    limit = 60
): { sections: ModelSection[]; hidden: number } {
    const terms = query.toLowerCase().split(/\s+/).filter(Boolean);
    const matches = (model: ModelOption) =>
        terms.every((term) => `${model.label} ${model.id}`.toLowerCase().includes(term));
    let left = limit;
    let hidden = 0;
    const shown = sections
        .map((section) => {
            const found = section.models.filter(matches);
            const kept = found.slice(0, Math.max(left, 0));
            left -= kept.length;
            hidden += found.length - kept.length;
            return { ...section, models: kept };
        })
        .filter((section) => section.models.length);
    return { sections: shown, hidden };
}

export const EFFORT_LABELS: Record<AiEffort, string> = {
    low: 'Bajo',
    medium: 'Medio',
    high: 'Alto',
    xhigh: 'Muy alto',
    max: 'Máximo',
};

/**
 * Los niveles de esfuerzo que se pueden elegir con ese modelo; vacío si no se puede.
 * Gemini admite distintos niveles según el modelo: solo se ofrecen los que tienen todos.
 */
export function effortLevels(provider: AiProvider, model?: ModelOption): AiEffort[] {
    switch (provider) {
        case 'anthropic':
        case 'claudeCode':
            return ['low', 'medium', 'high', 'xhigh', 'max'];
        case 'openrouter':
            return model?.reasoning ? ['low', 'medium', 'high'] : [];
        case 'gemini':
            return ['low', 'high'];
        default:
            return [];
    }
}

/** El esfuerzo que se pide: el elegido, si ese modelo lo admite. */
export function chosenEffort(config: AiConfig, model?: ModelOption): AiEffort | undefined {
    const effort = config.effort?.[config.provider];
    return effort && effortLevels(config.provider, model).includes(effort) ? effort : undefined;
}

/** Qué pasa sin elegir nada. */
export function defaultEffortLabel(provider: AiProvider): string {
    if (provider === 'anthropic') return 'Predeterminado (medio)';
    if (provider === 'claudeCode') return 'El de Claude Code';
    return 'El del modelo';
}
