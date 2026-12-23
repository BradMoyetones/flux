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
    /** Los que van arriba en la lista, además de los que destaque él; el primero, si no se elige otro. */
    suggested: Suggested[];
    /** Lo que conviene saber al elegir modelo. */
    hint?: string;
}

/** Un modelo que recomendamos, con por qué. */
export interface Suggested extends ModelOption {
    note?: string;
}

export interface ModelSection {
    title?: string;
    models: Suggested[];
}

export const PROVIDERS: ProviderInfo[] = [
    {
        id: 'anthropic',
        label: 'Anthropic',
        description: 'Claude. Es el que mejor maneja las herramientas del editor.',
        recommended: true,
        keyUrl: 'https://platform.claude.com/settings/keys',
        keyPlaceholder: 'sk-ant-…',
        // Como `default_model` en `services/ai/provider.rs`.
        suggested: [{ id: 'claude-opus-5-6', label: 'Claude Opus 5.6', note: 'Predeterminado' }],
    },
    {
        id: 'claudeCode',
        label: 'Claude Code',
        description: 'Tu suscripción de Claude, a través de Claude Code instalado en este equipo. Sin clave.',
        suggested: [{ id: 'default', label: 'El que use Claude Code' }],
        hint: 'Cuenta para el límite de uso de tu plan, como Claude Code en la terminal. Aquí solo usa las herramientas de Flux: no lee ni cambia tus archivos.',
    },
    {
        id: 'openrouter',
        label: 'OpenRouter',
        description: 'Cientos de modelos con una sola clave.',
        keyUrl: 'https://openrouter.ai/settings/keys',
        keyPlaceholder: 'sk-or-…',
        // Los gratis se miraron en su catálogo el 18-12-2026: cambian a menudo.
        suggested: [
            { id: 'z-ai/glm-5.3:free', label: 'GLM 5.3', note: 'Gratis', free: true },
            { id: 'nvidia/nemotron-3-ultra-550b-a55b:free', label: 'Nemotron 3 Ultra', note: 'Gratis', free: true },
            { id: 'nvidia/nemotron-3.5-super-vl:free', label: 'Nemotron 3.5 Super', note: 'Gratis', free: true },
            { id: 'google/gemma-4-31b-it:free', label: 'Gemma 4 31B', note: 'Gratis', free: true },
            { id: 'anthropic/claude-sonnet-5.6', label: 'Claude Sonnet 5.6', note: 'De pago · el mejor con el editor' },
        ],
        hint: 'Los gratis tienen un límite de 50 peticiones al día (1.000 si alguna vez compraste 10 US$ de saldo). Cada paso del asistente es una petición.',
    },
    {
        id: 'gemini',
        label: 'Google Gemini',
        description: 'Los modelos de Google, con una clave de AI Studio.',
        keyUrl: 'https://aistudio.google.com/apikey',
        keyPlaceholder: 'AIza…',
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
    return config.models[config.provider] || providerInfo(config.provider).suggested[0]?.id;
}

/**
 * Los nuestros y los que destaca el proveedor. Uno nuestro que el proveedor ya no tiene no sale; si
 * la lista no llegó, salen todos.
 */
function recommended(provider: AiProvider, models: ModelOption[]): Suggested[] {
    const { suggested } = providerInfo(provider);
    const live = new Map(models.map((m) => [m.id, m]));
    return [
        ...suggested.filter((s) => !models.length || live.has(s.id)).map((s) => ({ ...live.get(s.id), ...s })),
        ...models.filter((m) => m.recommended && !suggested.some((s) => s.id === m.id)),
    ];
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
    const pool = recommended(config.provider, models);
    const free = needsFree || pool.find((m) => m.id === current)?.free;
    return pool.find((m) => m.id !== current && !skip.includes(m.id) && (!free || m.free));
}

/** La lista del selector: los recomendados arriba, luego los gratis y luego el resto. */
export function modelSections(provider: AiProvider, models: ModelOption[]): ModelSection[] {
    if (!providerInfo(provider).suggested.length) return [{ models }];
    const picks = recommended(provider, models);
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

const compact = new Intl.NumberFormat('es', { notation: 'compact' });

/** Una línea sobre el modelo: lo que cuenta el proveedor o, si no cuenta nada, cuánto le cabe. */
export function modelDetail({ description, context, output }: ModelOption): string {
    if (description) return description;
    return [context && `Contexto de ${compact.format(context)}`, output && `respuesta de ${compact.format(output)}`]
        .filter(Boolean)
        .join(' · ');
}

export const EFFORT_LABELS: Record<AiEffort, string> = {
    low: 'Bajo',
    medium: 'Medio',
    high: 'Alto',
    xhigh: 'Muy alto',
    max: 'Máximo',
};

/** Todos los niveles, de menos a más. */
export const EFFORTS = Object.keys(EFFORT_LABELS) as AiEffort[];

/** Los niveles que admiten los modelos de un proveedor que no lo dice de cada uno. */
const PROVIDER_EFFORTS: Partial<Record<AiProvider, AiEffort[]>> = {
    anthropic: EFFORTS,
    claudeCode: EFFORTS,
    // Cambian según el modelo: solo los que tienen todos.
    gemini: ['low', 'high'],
};

/** Los niveles de esfuerzo que se pueden elegir con ese modelo; vacío si no se puede. */
export const effortLevels = (provider: AiProvider, model?: ModelOption): AiEffort[] =>
    model?.efforts ?? PROVIDER_EFFORTS[provider] ?? [];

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
