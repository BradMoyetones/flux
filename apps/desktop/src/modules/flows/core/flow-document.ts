import type { Edge, Node } from '@xyflow/react';
import type { FlowInput, NodeStatus, Workflow, WorkflowMetadata } from '@flux/api';
import { isSide, type Side } from './sides';

export type AppNodeData = {
    name: string;
    label: string;
    config: Record<string, any>;
    settings?: Record<string, unknown>;
    status?: NodeStatus;
    input?: unknown;
    output?: unknown;
    error?: string | null;
    /** Cuándo empezó y cuánto tardó, en ms. */
    startedAt?: number;
    ms?: number;
    /** Se está probando este nodo suelto. */
    testing?: boolean;
    /** Lo creó o lo cambió el asistente de IA en esta sesión. No se guarda. */
    ai?: 'new' | 'changed';
};

export type AppNode = Node<AppNodeData>;

/** Los lados que se eligieron a mano. Sin elegir, la línea va por donde queda más directa. */
export type EdgeSides = { fromSide?: Side; toSide?: Side };

export type AppEdge = Edge<EdgeSides>;

/** Lo que un flujo guarda. Un campo nuevo de un nodo o de una conexión se añade aquí. */
export interface FlowDoc {
    name: string;
    description: string;
    /** Sin ninguno no aparece: la huella de un flujo no cambia porque exista la opción. */
    inputs?: FlowInput[];
    nodes: {
        id: string;
        type: string;
        name: string;
        label: string;
        config: Record<string, any>;
        settings: Record<string, unknown>;
        position: { x: number; y: number };
    }[];
    edges: ({
        id: string;
        source: string;
        target: string;
        sourceHandle: string | null;
        targetHandle: string | null;
    } & EdgeSides)[];
}

/** La parte del estado del editor que va al archivo. */
export interface DocState {
    workflowName: string;
    description?: string;
    inputs?: FlowInput[];
    nodes: AppNode[];
    edges: AppEdge[];
}

export function stateToDoc(s: DocState): FlowDoc {
    return {
        name: s.workflowName,
        description: s.description ?? '',
        inputs: s.inputs?.length ? s.inputs : undefined,
        nodes: s.nodes.map((n) => ({
            id: n.id,
            type: n.type || 'default',
            name: n.data.name || n.id,
            label: n.data.label,
            config: n.data.config,
            settings: n.data.settings ?? {},
            position: { x: Math.round(n.position.x), y: Math.round(n.position.y) },
        })),
        edges: s.edges.map((e) => ({
            id: e.id,
            source: e.source,
            target: e.target,
            sourceHandle: e.sourceHandle ?? null,
            targetHandle: e.targetHandle ?? null,
            // Sin elegir no aparecen: la huella de un flujo no cambia porque exista la opción.
            fromSide: e.data?.fromSide,
            toSide: e.data?.toSide,
        })),
    };
}

export function docToState(doc: FlowDoc): DocState {
    return {
        workflowName: doc.name,
        description: doc.description,
        inputs: doc.inputs ?? [],
        nodes: doc.nodes.map((n) => ({
            id: n.id,
            type: n.type,
            position: n.position,
            data: { name: n.name, label: n.label, config: n.config, settings: n.settings },
        })),
        edges: doc.edges.map(({ fromSide, toSide, ...edge }) => ({ ...edge, data: { fromSide, toSide } })),
    };
}

export function workflowToDoc(workflow: Workflow): FlowDoc {
    return {
        name: workflow.name || 'Sin Título',
        description: workflow.description || '',
        inputs: workflow.inputs?.map(({ key, type, default: value }) => ({ key, type, default: value ?? '' })),
        nodes: workflow.nodes.map((n, index) => ({
            id: n.id,
            type: n.type || 'http',
            name: n.name || `node_${index + 1}`,
            label: n.label || 'Node',
            config: n.config || {},
            settings: n.settings ?? {},
            position: n.position || { x: 200, y: index * 150 },
        })),
        edges: workflow.edges.map((e) => ({
            id: e.id,
            source: e.source,
            target: e.target,
            sourceHandle: e.sourceHandle ?? null,
            targetHandle: e.targetHandle ?? null,
            fromSide: isSide(e.fromSide) ? e.fromSide : undefined,
            toSide: isSide(e.toSide) ? e.toSide : undefined,
        })),
    };
}

/** Huella estable del documento (sin estado de ejecución ni selección). */
export function snapshotOf(s: DocState): string {
    return JSON.stringify(stateToDoc(s));
}

export function buildWorkflow(
    s: DocState & { workflowId: string; metadata?: WorkflowMetadata },
    path: string | undefined
): Workflow {
    return { id: s.workflowId, path, metadata: s.metadata, ...stateToDoc(s) };
}
