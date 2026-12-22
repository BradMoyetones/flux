import type { z } from 'zod';
import type { GlobalVariable, NodeSpec, WorkflowChoice } from '@flux/api';
import type { FlowStoreApi } from '@/modules/flows/core/use-flow-store';
import type { SectionId } from '@/modules/settings/lib/data';

/** Lo que se puede enseñar a la persona, además de un nodo. */
export type Place =
    | { what: 'runs'; run?: string }
    | { what: 'flow_settings' }
    | { what: 'settings'; section: SectionId; connector?: string };

/** El tema y el color de la aplicación, que solo conoce la interfaz. */
export interface Appearance {
    theme: string;
    color: string;
}

/** Con qué trabajan las herramientas: el flujo de la pestaña, u otro, y la interfaz que lo enseña. */
export interface ToolContext {
    /** En el que se trabaja ahora. Empieza siendo el de la pestaña; se cambia con `work`. */
    flow: FlowStoreApi;
    /** El de la pestaña del chat. */
    home: FlowStoreApi;
    /** Sigue en otro flujo abierto: lo que se cambie en él también se deshace de una vez. */
    work: (flow: FlowStoreApi) => void;
    /** ¿Se ha trabajado en ese archivo en esta respuesta? */
    isBusy: (path: string) => boolean;
    specs: NodeSpec[];
    variables: () => Promise<GlobalVariable[]>;
    workflows: () => Promise<WorkflowChoice[]>;
    /** Los nodos nuevos que ya tienen sitio elegido: al terminar no se recolocan. */
    placed: Set<string>;
    /** Enseña el nodo en el panel de la derecha. */
    reveal: (nodeId: string, tab: 'config' | 'result') => void;
    show: (place: Place) => void;
    appearance: { get: () => Appearance; set: (change: Partial<Appearance>) => void };
    /** La persona detuvo la respuesta: no se sigue esperando. */
    signal: AbortSignal;
}

/** Un campo que cambió, para enseñarlo en el chat. */
export interface FieldDiff {
    /** La clave, para el modelo. */
    key: string;
    /** El nombre que ve la persona. */
    field: string;
    before: string;
    after: string;
}

export interface ToolResult {
    /** Lo que lee el modelo. */
    content: unknown;
    diff?: FieldDiff[];
}

/**
 * `edit`: cambia el lienzo o prueba algo que no sale de Flux. `run`: actúa fuera de Flux. `code`:
 * ejecuta código en el equipo. `app`: toca lo que no se deshace con ⌘Z, como guardar o una variable.
 */
export type ApprovalKind = 'edit' | 'run' | 'code' | 'app';

/** Un permiso por pedir, con lo que la persona necesita ver para decidir. */
export interface Approval {
    kind: ApprovalKind;
    /** En vez de la explicación de siempre para su `kind`. */
    detail?: string;
    diff?: FieldDiff[];
    /** Lo que no cabe en una línea: el código, un cuerpo JSON. Se enseña entero. */
    blocks?: TextBlock[];
    /** Lo que hay que hacer al concederlo, sobre lo mismo que se enseñó. */
    grant?: () => Promise<void>;
}

export interface TextBlock {
    title: string;
    /** El de `@codemirror/language-data`. */
    lang: string;
    text: string;
}

export interface FlowTool<I = any> {
    name: string;
    /** Para el modelo: qué hace y cuándo usarla. */
    description: string;
    input: z.ZodType<I>;
    /** El permiso que necesita; ninguno si solo lee. Falla si lo que se pide no vale: así no se pregunta en vano. */
    approval?: (input: I, ctx: ToolContext) => Approval | undefined | Promise<Approval | undefined>;
    /** Los datos como se enseñan y se guardan en el chat, si llevan algo secreto. */
    masked?: (input: I) => unknown;
    /** Para la persona: «Añadir Petición HTTP». */
    title: (input: I) => string;
    /** Lo que se ve mientras el modelo aún escribe la llamada: «Leyendo el flujo». */
    doing: string;
    run: (input: I, ctx: ToolContext) => ToolResult | Promise<ToolResult>;
}

/** Un fallo que el modelo puede corregir: le llega como error, con el porqué. */
export class ToolError extends Error {}

export const defineTool = <I>(tool: FlowTool<I>): FlowTool<I> => tool;
