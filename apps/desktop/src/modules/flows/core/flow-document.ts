import type { Edge, Node } from '@xyflow/react';
import type { CanvasNote, FlowInput, NodeStatus, Overlap, Workflow, WorkflowMetadata } from '@flux/api';
import { readNotes, toAppNote, toCanvasNote, type AppNote } from './notes';
import { isSide, type Side } from './sides';

export type AppNodeData = {
    name: string;
    label: string;
    config: Record<string, any>;
    settings?: Record<string, unknown>;
    /** La de su tipo (`NodeSpec.version`). */
    version?: number;
    status?: NodeStatus;
    input?: unknown;
    output?: unknown;
    error?: string | null;
    /** Cuándo empezó y cuánto tardó, en ms. */
    startedAt?: number;
    ms?: number;
    /** Por qué vuelta va, si repite. */
    progress?: { done: number; total: number };
    /** Se está probando este nodo suelto. */
    testing?: boolean;
    /** Lo creó o lo cambió el asistente de IA en esta sesión. No se guarda. */
    ai?: 'new' | 'changed';
};

export type AppNode = Node<AppNodeData>;

/** Los lados que se eligieron a mano. Sin elegir, la línea va por donde queda más directa. */
export type EdgeSides = { fromSide?: Side; toSide?: Side };

export type AppEdge = Edge<EdgeSides>;

/**
 * Lo que un flujo guarda. Un campo nuevo de un nodo o de una conexión se añade aquí. Los opcionales
 * no aparecen sin usarlos: la huella de un flujo no cambia porque exista la opción.
 */
export interface FlowDoc {
    name: string;
    description: string;
    inputs?: FlowInput[];
    overlap?: Overlap;
    nodes: {
        id: string;
        type: string;
        name: string;
        label: string;
        config: Record<string, any>;
        settings: Record<string, unknown>;
        position: { x: number; y: number };
        version?: number;
    }[];
    edges: ({
        id: string;
        source: string;
        target: string;
        sourceHandle: string | null;
        targetHandle: string | null;
    } & EdgeSides)[];
    notes?: CanvasNote[];
}

/** La parte del estado del editor que va al archivo. */
export interface DocState {
    workflowName: string;
    description?: string;
    inputs?: FlowInput[];
    overlap?: Overlap;
    nodes: AppNode[];
    edges: AppEdge[];
    notes?: AppNote[];
}

export function stateToDoc(s: DocState): FlowDoc {
    return {
        name: s.workflowName,
        description: s.description ?? '',
        inputs: s.inputs?.length ? s.inputs : undefined,
        overlap: s.overlap === 'skip' ? undefined : s.overlap,
        nodes: s.nodes.map((n) => ({
            id: n.id,
            type: n.type || 'default',
            name: n.data.name || n.id,
            label: n.data.label,
            config: n.data.config,
            settings: n.data.settings ?? {},
            position: { x: Math.round(n.position.x), y: Math.round(n.position.y) },
            version: n.data.version,
        })),
        edges: s.edges.map((e) => ({
            id: e.id,
            source: e.source,
            target: e.target,
            sourceHandle: e.sourceHandle ?? null,
            targetHandle: e.targetHandle ?? null,
            fromSide: e.data?.fromSide,
            toSide: e.data?.toSide,
        })),
        notes: s.notes?.length ? s.notes.map(toCanvasNote) : undefined,
    };
}

export function docToState(doc: FlowDoc): DocState {
    return {
        workflowName: doc.name,
        description: doc.description,
        inputs: doc.inputs ?? [],
        overlap: doc.overlap ?? 'skip',
        nodes: doc.nodes.map((n) => ({
            id: n.id,
            type: n.type,
            position: n.position,
            data: { name: n.name, label: n.label, config: n.config, settings: n.settings, version: n.version },
        })),
        edges: doc.edges.map(({ fromSide, toSide, ...edge }) => ({ ...edge, data: { fromSide, toSide } })),
        notes: (doc.notes ?? []).map(toAppNote),
    };
}

export function workflowToDoc(workflow: Workflow): FlowDoc {
    return {
        name: workflow.name || 'Sin Título',
        description: workflow.description || '',
        inputs: workflow.inputs?.map(({ key, type, default: value }) => ({ key, type, default: value ?? '' })),
        overlap: workflow.overlap,
        nodes: workflow.nodes.map((n, index) => ({
            id: n.id,
            type: n.type || 'http',
            name: n.name || `node_${index + 1}`,
            label: n.label || 'Node',
            config: n.config || {},
            settings: n.settings ?? {},
            position: n.position || { x: 200, y: index * 150 },
            version: n.version,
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
        notes: readNotes(workflow.notes),
    };
}

const snapshots = new WeakMap<DocState, string>();

/**
 * Huella estable del documento (sin estado de ejecución ni selección). La piden a la vez el historial, las
 * pestañas y el chat por cada cambio: se calcula una vez por estado, que nunca se modifica, se reemplaza.
 */
export function snapshotOf(s: DocState): string {
    let snapshot = snapshots.get(s);
    if (snapshot === undefined) snapshots.set(s, (snapshot = JSON.stringify(stateToDoc(s))));
    return snapshot;
}

export function buildWorkflow(
    s: DocState & { workflowId: string; metadata?: WorkflowMetadata },
    path: string | undefined
): Workflow {
    return { id: s.workflowId, path, metadata: s.metadata, ...stateToDoc(s) };
}
