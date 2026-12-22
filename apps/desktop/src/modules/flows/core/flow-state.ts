import type { StoreApi } from 'zustand/vanilla';
import type { Connection, OnEdgesChange, OnNodesChange } from '@xyflow/react';
import type {
    CanvasNote,
    FlowInput,
    Given,
    NodeExecutionEvent,
    NodeRunData,
    Overlap,
    RunRecord,
    Scheduled,
    WorkflowMetadata,
} from '@flux/api';

import type { AppEdge, AppNode, AppNodeData } from './flow-document';
import type { AppNote, CanvasNode } from './notes';
import type { Box } from './sides';

export interface FlowState {
    workflowId: string;
    workflowName: string;
    workflowPath?: string;
    originalWorkflowName: string;
    description?: string;
    metadata?: WorkflowMetadata;
    /** Lo que el flujo pide al empezar. */
    inputs: FlowInput[];
    /** Qué pasa si se lanza estando ya en marcha. */
    overlap: Overlap;
    nodes: AppNode[];
    edges: AppEdge[];
    /** Las notas y los grupos del lienzo. Aparte de los nodos: no son parte de lo que se ejecuta. */
    notes: AppNote[];
    /** Hay una ejecución en marcha. */
    isExecuting: boolean;
    /** La que se ve en el lienzo: la última que empezó. Puede haber otras a la vez. */
    runId?: string;
    /** Lo que se contestó en la última ejecución, donde no era lo propuesto. No se guarda. */
    answers?: { from?: string; given: Given };
    /** Hay resultados de «Probar» que no son de una ejecución guardada. */
    tested: boolean;
    /** Si empieza solo y está activo, cuándo toca. */
    schedule: Scheduled | null;
    /** El historial, con la más reciente primero. */
    runs: RunRecord[];

    /** El documento ya se cargó desde disco. */
    loaded: boolean;
    /** Error al cargar (archivo borrado, ilegible, fuera del workspace…). */
    loadError?: string;
    /** Huella del documento tal como está en disco. `snapshotOf(estado) !== savedSnapshot` ⇒ hay cambios sin guardar. */
    savedSnapshot: string;
    /** El archivo tiene un disparador que empieza solo, y al guardarlo se pudo activar. */
    savedRunningAlone: boolean;
    /** Huellas para deshacer (la última, la más reciente) y para rehacer. */
    past: string[];
    future: string[];

    /** De los nodos y de las notas, que en React Flow van juntos. */
    onNodesChange: OnNodesChange<CanvasNode>;
    onEdgesChange: OnEdgesChange<AppEdge>;
    /** Une dos nodos. `sourceHandle` es la salida («Sí», «No»); por qué lado va la línea, en `data`. */
    onConnect: (connection: Connection & Pick<AppEdge, 'data'>) => void;
    setNodes: (nodes: AppNode[]) => void;
    setEdges: (edges: AppEdge[]) => void;
    setWorkflowName: (name: string) => void;
    setDescription: (desc: string) => void;
    setOverlap: (overlap: Overlap) => void;
    /** Cambia los datos de entrada. `renamed`: el que cambió de clave, también en las expresiones y los horarios. */
    setInputs: (inputs: FlowInput[], renamed?: { from: string; to: string }) => void;
    /** Los valores propuestos para ejecutar desde ese disparador. */
    givenFor: (from?: string) => Given;

    /** Añade un nodo y lo deja seleccionado. Sin posición, va a la derecha del último. Devuelve su id. */
    addNode: (
        node: { type: string; position?: { x: number; y: number } } & Pick<
            AppNodeData,
            'label' | 'config' | 'settings' | 'version'
        >
    ) => string;
    duplicateNode: (nodeId: string) => string | undefined;
    removeNode: (nodeId: string) => void;
    /** Cambia la etiqueta o la configuración de un nodo. */
    updateNode: (nodeId: string, data: Partial<Pick<AppNodeData, 'label' | 'config' | 'settings'>>) => void;
    /** Cambia el nombre de un nodo y las expresiones que lo usan. Devuelve por qué no se pudo, si no vale. */
    renameNode: (nodeId: string, name: string) => string | undefined;
    setNotes: (notes: AppNote[]) => void;
    /** Añade una nota o un grupo y lo deja elegido. */
    addNote: (kind: CanvasNote['kind'], box: Box) => void;
    updateNote: (id: string, patch: Partial<Pick<CanvasNote, 'text' | 'color'>>) => void;
    /** Quita una nota o un grupo. Lo que había dentro del grupo se queda. */
    removeNote: (id: string) => void;
    updateNodeStatus: (event: Pick<NodeExecutionEvent, 'node_id' | 'status'> & Partial<NodeRunData>) => void;
    /** Ejecuta solo este nodo, con los datos que dejaron los anteriores. Devuelve por qué no se pudo, si falló. */
    testNode: (nodeId: string) => Promise<string | undefined>;
    /** Ejecuta el flujo una vez, ahora. Con `from`, un disparador, solo lo que cuelga de él. `values`: los datos de entrada. Devuelve por qué no se pudo, si falló. */
    executeWorkflow: (from?: string, values?: Given) => Promise<string | undefined>;
    stopWorkflow: () => Promise<void>;
    /** Activa o pausa la programación. Devuelve si se pudo. */
    setActive: (active: boolean) => Promise<boolean>;
    /** Pregunta al motor si se está ejecutando y cuándo le toca. */
    hydrateExecutionState: () => Promise<void>;
    loadRuns: () => Promise<void>;
    /** Carga el workflow. Es idempotente: si ya está cargado ese path no hace nada (salvo `force`). */
    loadWorkflow: (filePath: string, options?: { force?: boolean }) => Promise<void>;
    /** Guarda y deja la programación como dice el flujo. Devuelve la ruta, que cambia con el nombre. */
    saveWorkflow: (currentPath?: string) => Promise<string | undefined>;
    undo: () => void;
    redo: () => void;
    /** Junta en un solo paso de deshacer todos los cambios hasta que se llame a lo que devuelve. */
    beginStep: () => () => void;
    /** Vuelve a lo guardado en disco. Se puede deshacer. */
    revert: () => void;
}

export type FlowStoreApi = StoreApi<FlowState>;
export type SetFlow = FlowStoreApi['setState'];
export type GetFlow = FlowStoreApi['getState'];
