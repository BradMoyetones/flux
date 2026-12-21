import type { z } from 'zod';
import type { GlobalVariable, NodeSpec, WorkflowChoice } from '@flux/api';
import type { FlowStoreApi } from '@/modules/flows/core/use-flow-store';

/** Con qué trabajan las herramientas: el flujo abierto en la pestaña y el editor que lo enseña. */
export interface ToolContext {
    flow: FlowStoreApi;
    specs: NodeSpec[];
    variables: () => Promise<GlobalVariable[]>;
    workflows: () => Promise<WorkflowChoice[]>;
    /** Enseña el nodo en el panel de la derecha. */
    reveal: (nodeId: string, tab: 'config' | 'result') => void;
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

/** `edit`: cambia el lienzo. `run`: hace algo fuera de Flux. */
export type Approval = 'edit' | 'run';

export interface FlowTool<I = any> {
    name: string;
    /** Para el modelo: qué hace y cuándo usarla. */
    description: string;
    input: z.ZodType<I>;
    /** El permiso que necesita; ninguno si solo lee. */
    approval?: (input: I, ctx: ToolContext) => Approval | undefined;
    /** Para la persona: «Añadir Petición HTTP». */
    title: (input: I) => string;
    /** Lo que se ve mientras el modelo aún escribe la llamada: «Leyendo el flujo». */
    doing: string;
    run: (input: I, ctx: ToolContext) => ToolResult | Promise<ToolResult>;
}

/** Un fallo que el modelo puede corregir: le llega como error, con el porqué. */
export class ToolError extends Error {}

export const defineTool = <I>(tool: FlowTool<I>): FlowTool<I> => tool;
