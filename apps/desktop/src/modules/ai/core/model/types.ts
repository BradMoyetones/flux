import type { AiEffort } from '@flux/api';

/**
 * Lo que el asistente necesita de un modelo, sea del proveedor que sea. Cada proveedor guarda
 * la conversación en su propio formato (ver `anthropic.ts`, `openai.ts`).
 */

export interface ToolSpec {
    name: string;
    description: string;
    /** JSON Schema de lo que recibe. */
    inputSchema: Record<string, unknown>;
}

export interface ToolCall {
    id: string;
    name: string;
    /** Sin validar: lo escribió el modelo. */
    input: unknown;
}

export interface ToolOutcome {
    id: string;
    content: string;
    isError: boolean;
}

/** Lo que dice la persona, o lo que devolvieron las herramientas que pidió el modelo. */
export type SessionInput = { text: string } | { results: ToolOutcome[] };

export interface Usage {
    /** Todo lo que leyó, también lo que salió de la caché. */
    input: number;
    output: number;
}

export interface Reply {
    toolCalls: ToolCall[];
    /** `tools`: espera los resultados. `cut`: se quedó sin espacio. `refused`: no quiso seguir. */
    stop: 'end' | 'tools' | 'cut' | 'refused';
    usage: Usage;
}

export interface ReplyHandlers {
    text(delta: string): void;
    thinking(delta: string): void;
    /** Empieza a escribir una llamada a una herramienta. */
    toolStart(call: { id: string; name: string }): void;
    /** La respuesta se pide de nuevo: lo recibido hasta ahora no vale. */
    restart(): void;
}

export interface ModelSession {
    /** Añade a la conversación. Si lo último ya es de la persona, se junta con ello. */
    push(input: SessionInput): void;
    /** Pide la siguiente respuesta. Solo entra en la conversación si llega entera. */
    next(handlers: ReplyHandlers, signal: AbortSignal): Promise<Reply>;
    /** Lo hablado, para guardarlo y seguir otro día con `SessionOptions.history`. */
    history(): unknown;
}

export interface SessionOptions {
    model: string;
    system: string;
    tools: ToolSpec[];
    /** Se lee en cada petición: cambiarlo no empieza otra conversación. `undefined`: el del modelo. */
    effort?: () => AiEffort | undefined;
    /** Pide que responda otro modelo si este se niega (ver `ModelOption.fallback`). */
    fallback?: () => boolean;
    /** Lo que devolvió `history()` en una sesión del mismo proveedor y modelo: sigue desde ahí. */
    history?: unknown;
}

export interface ModelOption {
    id: string;
    label: string;
    /** Lo que cuenta el proveedor de él, tal cual llega. */
    description?: string;
    /** Cuántos tokens caben, si se sabe. */
    context?: number;
    /** Cuántos tokens puede escribir en una respuesta, si se sabe. */
    output?: number;
    /** El proveedor lo destaca: va arriba en la lista. */
    recommended?: boolean;
    /** No cuesta nada usarlo (con el límite que ponga el proveedor). */
    free?: boolean;
    /** Los niveles de esfuerzo que admite. Sin él, los de su proveedor (ver `effortLevels`). */
    efforts?: AiEffort[];
    /** Otro modelo puede responder si este se niega. */
    fallback?: boolean;
}
