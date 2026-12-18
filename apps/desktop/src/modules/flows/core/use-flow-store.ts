import { useStore } from 'zustand';
import { createStore, type StoreApi } from 'zustand/vanilla';
import { getDefaultStore } from 'jotai';
import {
  Connection,
  Edge,
  EdgeChange,
  Node,
  NodeChange,
  addEdge,
  OnNodesChange,
  OnEdgesChange,
  OnConnect,
  applyNodeChanges,
  applyEdgeChanges,
} from '@xyflow/react';
import { toast } from 'sonner';
import {
  api,
  type NodeExecutionEvent,
  type NodeRunData,
  type WorkflowExecutionEvent,
  type NodeStatus,
  type Workflow,
  type RunRecord,
  type Scheduled,
  type Trigger,
  type SchedulerStatus,
  type WorkflowMetadata
} from '@flux/api';

import { FLOW_ROUTE_PATTERN, resolveRoute } from '@/shared/router/route-meta';
import { useTabId } from '@/shared/state/tab-context';
import { errorMessage } from '@/shared/utils/error-message';
import { onTabClosed, tabsAtom } from '@/shared/state/tabs';
import { nodeNameError, renameReferences, uniqueNodeName } from './node-names';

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

export interface FlowState {
  workflowId: string;
  workflowName: string;
  workflowPath?: string;
  originalWorkflowName: string;
  description?: string;
  metadata?: WorkflowMetadata;
  trigger: Trigger;
  nodes: AppNode[];
  edges: Edge[];
  /** Hay una ejecución en marcha. */
  isExecuting: boolean;
  /** Hay resultados de «Probar» que no son de una ejecución guardada. */
  tested: boolean;
  /** Si está programado y activo, cuándo toca. */
  schedule: Scheduled | null;
  /** El historial, con la más reciente primero. */
  runs: RunRecord[];

  /** El documento ya se cargó desde disco. */
  loaded: boolean;
  /** Error al cargar (archivo borrado, ilegible, fuera del workspace…). */
  loadError?: string;
  /** Huella del documento tal como está en disco. `snapshotOf(estado) !== savedSnapshot` ⇒ hay cambios sin guardar. */
  savedSnapshot: string;
  /** El trigger que hay en el archivo. */
  savedTrigger: Trigger;
  /** Huellas para deshacer (la última, la más reciente) y para rehacer. */
  past: string[];
  future: string[];

  onNodesChange: OnNodesChange<AppNode>;
  onEdgesChange: OnEdgesChange;
  onConnect: OnConnect;
  setNodes: (nodes: AppNode[]) => void;
  setEdges: (edges: Edge[]) => void;
  setTrigger: (trigger: Trigger) => void;
  setWorkflowName: (name: string) => void;
  setDescription: (desc: string) => void;

  /** Añade un nodo y lo deja seleccionado. Sin posición, va a la derecha del último. Devuelve su id. */
  addNode: (node: { type: string; position?: { x: number; y: number } } & Pick<AppNodeData, 'label' | 'config' | 'settings'>) => string;
  duplicateNode: (nodeId: string) => string | undefined;
  removeNode: (nodeId: string) => void;
  /** Cambia la etiqueta o la configuración de un nodo. */
  updateNode: (nodeId: string, data: Partial<Pick<AppNodeData, 'label' | 'config' | 'settings'>>) => void;
  /** Cambia el nombre de un nodo y las expresiones que lo usan. Devuelve por qué no se pudo, si no vale. */
  renameNode: (nodeId: string, name: string) => string | undefined;
  updateNodeStatus: (event: Pick<NodeExecutionEvent, 'node_id' | 'status'> & Partial<NodeRunData>) => void;
  /** Ejecuta solo este nodo, con los datos que dejaron los anteriores. */
  testNode: (nodeId: string) => Promise<void>;
  /** Ejecuta el flujo una vez, ahora. */
  executeWorkflow: () => Promise<void>;
  stopWorkflow: () => Promise<void>;
  /** Activa o pausa la programación. */
  setActive: (active: boolean) => Promise<void>;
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

// ─────────────────────────────────────────────────────────────────────────────
// Documento ↔ estado, huella (dirty) y borradores
// ─────────────────────────────────────────────────────────────────────────────

interface FlowDoc {
  name: string;
  description: string;
  trigger: Trigger;
  nodes: { id: string; type: string; name: string; label: string; config: Record<string, any>; settings: Record<string, unknown>; position: { x: number; y: number } }[];
  edges: { id: string; source: string; target: string; sourceHandle: string | null; targetHandle: string | null }[];
}

function stateToDoc(s: Pick<FlowState, 'workflowName' | 'description' | 'trigger' | 'nodes' | 'edges'>): FlowDoc {
  return {
    name: s.workflowName,
    description: s.description ?? '',
    trigger: s.trigger,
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
    })),
  };
}

function docToState(doc: FlowDoc): Pick<FlowState, 'workflowName' | 'description' | 'trigger' | 'nodes' | 'edges'> {
  return {
    workflowName: doc.name,
    description: doc.description,
    trigger: doc.trigger,
    nodes: doc.nodes.map((n) => ({
      id: n.id,
      type: n.type,
      position: n.position,
      data: { name: n.name, label: n.label, config: n.config, settings: n.settings },
    })),
    edges: doc.edges.map((e) => ({
      id: e.id,
      source: e.source,
      target: e.target,
      sourceHandle: e.sourceHandle,
      targetHandle: e.targetHandle,
    })),
  };
}

function workflowToDoc(workflow: Workflow): FlowDoc {
  return {
    name: workflow.name || 'Sin Título',
    description: workflow.description || '',
    trigger: (workflow.trigger as Trigger) ?? { type: 'manual' },
    nodes: workflow.nodes.map((n, index) => ({
      id: n.id,
      type: n.type || 'http', // Default to http for now
      name: (n as any).name || `node_${index + 1}`,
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
    })),
  };
}

/** Huella estable del documento (sin estado de ejecución ni selección). */
export function snapshotOf(s: Pick<FlowState, 'workflowName' | 'description' | 'trigger' | 'nodes' | 'edges'>): string {
  return JSON.stringify(stateToDoc(s));
}

function buildWorkflow(s: FlowState, path: string | undefined): Workflow {
  return {
    id: s.workflowId,
    name: s.workflowName,
    description: s.description,
    path,
    metadata: s.metadata,
    trigger: s.trigger,
    nodes: s.nodes.map((n) => ({
      id: n.id,
      name: n.data.name || n.id,
      type: n.type || 'default',
      label: n.data.label,
      config: n.data.config,
      settings: n.data.settings ?? {},
      position: n.position,
    })),
    edges: s.edges.map((e) => ({
      id: e.id,
      source: e.source,
      target: e.target,
      sourceHandle: e.sourceHandle,
      targetHandle: e.targetHandle,
    })),
  };
}

/** Los nodos tal como están antes de ejecutarse. */
function withoutResults(nodes: AppNode[]): AppNode[] {
  return nodes.map((n) => ({
    ...n,
    data: { ...n.data, status: 'pending', ms: undefined, input: undefined, output: undefined, error: undefined },
  }));
}

// Borradores: los cambios sin guardar sobreviven a un reinicio de la app. Solo se
// restauran si el archivo en disco sigue igual que cuando se escribió el borrador.
const DRAFT_PREFIX = 'flux.draft.v1:';
const DRAFT_DEBOUNCE_MS = 600;

interface Draft { base: string; doc: FlowDoc }

function readDraft(path: string): Draft | undefined {
  try {
    const raw = localStorage.getItem(DRAFT_PREFIX + path);
    if (!raw) return undefined;
    const draft = JSON.parse(raw) as Draft;
    return typeof draft?.base === 'string' && draft.doc ? draft : undefined;
  } catch {
    return undefined;
  }
}

function writeDraft(path: string, draft: Draft) {
  try { localStorage.setItem(DRAFT_PREFIX + path, JSON.stringify(draft)); } catch { /* cuota llena: se ignora */ }
}

function removeDraft(path: string | undefined) {
  if (!path) return;
  try { localStorage.removeItem(DRAFT_PREFIX + path); } catch { /* noop */ }
}

// ─────────────────────────────────────────────────────────────────────────────
// Un store por TAB (no un singleton global)
// ─────────────────────────────────────────────────────────────────────────────

// Deshacer: cada ráfaga de cambios del documento (arrastrar un nodo, escribir en un campo) es un paso.
// Lo que no va al archivo (resultados, selección, tamaños) no cuenta, así que ejecutar no llena el historial.
const HISTORY_PAUSE_MS = 500;
const HISTORY_LIMIT = 100;

function createFlowStore(enableDrafts: boolean): { store: FlowStoreApi; dispose: () => void } {
  // La huella del último paso; durante una ráfaga, la de antes de empezarla.
  let recorded = '';
  let inBurst = false;
  let pause: ReturnType<typeof setTimeout> | undefined;
  // Pasos abiertos con `beginStep`: mientras haya alguno, la ráfaga no se cierra por pausa.
  let held = 0;
  // Cada nodo tal como se vio por última vez: un nodo borrado vuelve con su último resultado.
  const seen = new Map<string, AppNode>();

  const closeBurst = () => {
    clearTimeout(pause);
    if (!inBurst) return;
    inBurst = false;
    recorded = snapshotOf(store.getState());
  };

  const resetHistory = (snapshot: string) => {
    clearTimeout(pause);
    inBurst = false;
    recorded = snapshot;
    store.setState({ past: [], future: [] });
  };

  /** Pone el documento de esa huella, sin perder los resultados ni la selección de los nodos que siguen. */
  const restore = (snapshot: string) => {
    recorded = snapshot;
    const doc = docToState(JSON.parse(snapshot) as FlowDoc);
    const edgeById = new Map(store.getState().edges.map((e) => [e.id, e]));
    store.setState({
      ...doc,
      nodes: doc.nodes.map((n) => {
        const before = seen.get(n.id);
        return { ...before, ...n, data: { ...before?.data, ...n.data } };
      }),
      edges: doc.edges.map((e) => ({ ...edgeById.get(e.id), ...e })),
    });
  };

  const store = createStore<FlowState>((set, get) => ({
    workflowId: crypto.randomUUID(),
    workflowName: "Flujo",
    originalWorkflowName: "Flujo",
    description: "",
    trigger: { type: "manual" },
    nodes: [],
    edges: [],
    isExecuting: false,
    tested: false,
    schedule: null,
    runs: [],
    loaded: false,
    savedSnapshot: '',
    savedTrigger: { type: "manual" },
    past: [],
    future: [],

    undo: () => {
      closeBurst();
      const { past, future } = get();
      if (!past.length) return;
      set({ past: past.slice(0, -1), future: [...future, recorded] });
      restore(past[past.length - 1]);
    },

    redo: () => {
      closeBurst();
      const { past, future } = get();
      if (!future.length) return;
      set({ past: [...past, recorded], future: future.slice(0, -1) });
      restore(future[future.length - 1]);
    },

    beginStep: () => {
      closeBurst();
      held++;
      let open = true;
      return () => {
        if (!open) return;
        open = false;
        held--;
        if (!held) closeBurst();
      };
    },

    revert: () => {
      closeBurst();
      const { savedSnapshot, past } = get();
      if (recorded === savedSnapshot) return;
      set({ past: [...past, recorded].slice(-HISTORY_LIMIT), future: [] });
      restore(savedSnapshot);
    },

    setTrigger: (trigger: Trigger) => set({ trigger }),
    setWorkflowName: (workflowName: string) => set({ workflowName }),
    setDescription: (description: string) => set({ description }),

    loadWorkflow: async (filePath: string, options) => {
      const current = get();
      if (!options?.force && current.loaded && current.workflowPath === filePath) return;

      set({ loadError: undefined });
      try {
        const workflow = await api.workflows.getWorkflow(filePath);
        const doc = workflowToDoc(workflow);

        set({
          ...docToState(doc),
          workflowId: workflow.id,
          workflowPath: filePath,
          originalWorkflowName: doc.name,
          metadata: workflow.metadata,
          savedTrigger: doc.trigger,
          loaded: true,
        });
        if (workflow.problems?.length) {
          toast.warning('El archivo está dañado y se abrió solo en parte', {
            description: `${workflow.problems.join('. ')}. Si guardas, se conserva una copia del original.`,
            duration: Infinity,
            closeButton: true,
          });
        }
        const base = snapshotOf(get());
        set({ savedSnapshot: base });
        // Un borrador restaurado es el primer paso: se puede deshacer hasta lo que hay en disco.
        resetHistory(base);

        // ¿Había cambios sin guardar de una sesión anterior? Solo valen si el archivo no cambió.
        if (enableDrafts) {
          const draft = readDraft(filePath);
          if (draft && draft.base === base) {
            const restored = docToState(draft.doc);
            if (snapshotOf(restored) !== base) {
              set(restored);
              toast.info('Se restauraron cambios sin guardar', { description: doc.name });
            }
          } else if (draft) {
            removeDraft(filePath);
          }
        }
      } catch (err) {
        console.error("Failed to load workflow", err);
        set({ loadError: errorMessage(err), loaded: false });
      }
    },

    onNodesChange: (changes: NodeChange<AppNode>[]) => {
      set({
        nodes: applyNodeChanges(changes, get().nodes),
      });
    },

    onEdgesChange: (changes: EdgeChange[]) => {
      set({
        edges: applyEdgeChanges(changes, get().edges),
      });
    },

    onConnect: (connection: Connection) => {
      set({
        edges: addEdge(connection, get().edges),
      });
    },

    setNodes: (nodes: AppNode[]) => {
      set({ nodes });
    },

    setEdges: (edges: Edge[]) => {
      set({ edges });
    },

    addNode: ({ type, position, ...data }) => {
      const { nodes } = get();
      const last = nodes[nodes.length - 1];
      const node: AppNode = {
        id: crypto.randomUUID(),
        type,
        // En píxeles enteros: con decimales el texto del nodo se ve borroso.
        position: position
          ? { x: Math.round(position.x), y: Math.round(position.y) }
          : last ? { x: Math.round(last.position.x) + 272, y: Math.round(last.position.y) } : { x: 0, y: 0 },
        selected: true,
        data: { name: uniqueNodeName(type, nodes), ...data },
      };
      set({ nodes: [...nodes.map((n) => (n.selected ? { ...n, selected: false } : n)), node] });
      return node.id;
    },

    duplicateNode: (nodeId) => {
      const node = get().nodes.find((n) => n.id === nodeId);
      return node && get().addNode({
        type: node.type ?? 'default',
        position: { x: node.position.x + 32, y: node.position.y + 120 },
        label: `${node.data.label} (copia)`,
        config: structuredClone(node.data.config),
        settings: structuredClone(node.data.settings),
      });
    },

    removeNode: (nodeId) => {
      set({
        nodes: get().nodes.filter((n) => n.id !== nodeId),
        edges: get().edges.filter((e) => e.source !== nodeId && e.target !== nodeId),
      });
    },

    updateNode: (nodeId, data) => {
      set({ nodes: get().nodes.map((n) => (n.id === nodeId ? { ...n, data: { ...n.data, ...data } } : n)) });
    },

    renameNode: (nodeId, name) => {
      const { nodes } = get();
      const previous = nodes.find((n) => n.id === nodeId)?.data.name;
      const error = nodeNameError(name, nodeId, nodes);
      if (error || !previous) return error;
      set({
        nodes: nodes.map((n) => ({
          ...n,
          data: {
            ...n.data,
            name: n.id === nodeId ? name : n.data.name,
            config: renameReferences(n.data.config, previous, name),
          },
        })),
      });
    },

    updateNodeStatus: ({ node_id, status, input, output, error }) => {
      const now = Date.now();
      set({
        nodes: get().nodes.map((node) => {
          if (node.id !== node_id) return node;
          const { data } = node;
          // Un reintento vuelve a avisar de que empieza: cuenta desde el primero.
          const startedAt = status === 'running' && data.status !== 'running' ? now : data.startedAt;
          const ms = status === 'success' || status === 'error' ? now - (startedAt ?? now) : undefined;
          // Lo que recibió llega al empezar, y lo que devolvió, al terminar.
          return { ...node, data: { ...data, status, startedAt, ms, input: input ?? data.input, output, error } };
        }),
      });
    },

    testNode: async (nodeId) => {
      const mark = (data: Partial<AppNodeData>) =>
        set({ nodes: get().nodes.map((n) => (n.id === nodeId ? { ...n, data: { ...n.data, ...data } } : n)) });
      set({ tested: true });
      mark({ testing: true, status: 'running', startedAt: Date.now(), ms: undefined, input: undefined, output: undefined, error: undefined });
      try {
        await api.execution.testNode(buildWorkflow(get(), get().workflowPath), nodeId);
      } catch (err) {
        mark({ status: undefined });
        toast.error('No se pudo probar el nodo', { description: errorMessage(err) });
      } finally {
        mark({ testing: false });
      }
    },

    executeWorkflow: async () => {
      const state = get();
      if (!state.workflowId || state.isExecuting) return;

      const payload = buildWorkflow(state, state.workflowPath);
      set({ isExecuting: true, tested: false, nodes: withoutResults(state.nodes) });
      try {
        await api.execution.executeWorkflow(payload);
      } catch (err) {
        set({
          isExecuting: false,
          nodes: get().nodes.map(n => ({ ...n, data: { ...n.data, status: undefined } })),
        });
        toast.error('No se pudo ejecutar el flujo', { description: errorMessage(err) });
      }
    },

    stopWorkflow: async () => {
      const { workflowId, isExecuting } = get();
      if (!isExecuting) return;
      try {
        // El backend emite workflow://status (cancelled) y los nodos pendientes pasan a 'cancelled'.
        await api.execution.stopWorkflow(workflowId);
      } catch (err) {
        toast.error('No se pudo detener el flujo', { description: errorMessage(err) });
      }
    },

    setActive: async (active) => {
      const state = get();
      try {
        if (active) await api.scheduler.scheduleWorkflow(buildWorkflow(state, state.workflowPath));
        else await api.scheduler.unscheduleWorkflow(state.workflowId);
      } catch (err) {
        toast.error(active ? 'No se pudo programar el flujo' : 'No se pudo pausar el flujo', { description: errorMessage(err) });
      }
      await get().hydrateExecutionState();
    },

    loadRuns: async () => {
      try {
        set({ runs: await api.runs.list(get().workflowId) });
      } catch (err) {
        toast.error('No se pudo leer el historial', { description: errorMessage(err) });
      }
    },

    hydrateExecutionState: async () => {
      const state = get();
      if (!state.workflowId) return;

      try {
        const { executing, scheduled } = await api.execution.getActiveWorkflows();
        set({
          isExecuting: executing.includes(state.workflowId),
          schedule: scheduled.find((s) => s.workflowId === state.workflowId) ?? null,
        });
      } catch (err) {
        console.error("Failed to hydrate execution state", err);
      }
    },

    saveWorkflow: async (currentPath?: string): Promise<string | undefined> => {
      const state = get();
      const startPath = currentPath ?? state.workflowPath;
      if (!startPath) return undefined;

      let pathToSave = startPath;

      // Check if renamed
      if (state.workflowName !== state.originalWorkflowName) {
        try {
          pathToSave = await api.workflows.renameWorkflow(startPath, state.workflowName);
          // Update original name so subsequent saves don't rename again
          set({ originalWorkflowName: state.workflowName });
        } catch (err) {
          console.error("Failed to rename workflow", err);
          throw err;
        }
      }

      try {
        await api.workflows.saveWorkflow(pathToSave, buildWorkflow(state, pathToSave));
      } catch (e) {
        console.error("Save failed", e);
        throw e;
      }
      removeDraft(startPath);
      removeDraft(pathToSave);
      // Lo que se haya cambiado mientras se guardaba sigue sin guardar.
      set({ workflowPath: pathToSave, savedSnapshot: snapshotOf(state), savedTrigger: state.trigger });

      // Programar un flujo lo activa; uno en pausa sigue en pausa.
      const wasScheduled = state.schedule !== null;
      if (state.trigger.type === 'cron') {
        if (wasScheduled || state.savedTrigger.type !== 'cron') await get().setActive(true);
      } else if (wasScheduled) {
        await get().setActive(false);
      }
      return pathToSave;
    },
  }));

  // Borrador (debounced): guarda los cambios sin guardar; lo borra cuando vuelve a coincidir con disco.
  let timer: ReturnType<typeof setTimeout> | undefined;
  const unsubscribe = enableDrafts
    ? store.subscribe((state) => {
        if (!state.loaded || !state.workflowPath) return;
        clearTimeout(timer);
        timer = setTimeout(() => {
          const s = store.getState();
          if (!s.loaded || !s.workflowPath) return;
          if (snapshotOf(s) === s.savedSnapshot) removeDraft(s.workflowPath);
          else writeDraft(s.workflowPath, { base: s.savedSnapshot, doc: stateToDoc(s) });
        }, DRAFT_DEBOUNCE_MS);
      })
    : () => {};

  const unsubscribeHistory = store.subscribe((state) => {
    for (const node of state.nodes) seen.set(node.id, node);
    if (!state.loaded || snapshotOf(state) === recorded) return;
    const starting = !inBurst;
    // Antes del setState, que vuelve a llamar a este listener: así ya ve la ráfaga abierta.
    inBurst = true;
    clearTimeout(pause);
    if (!held) pause = setTimeout(closeBurst, HISTORY_PAUSE_MS);
    // Al empezar la ráfaga, lo de antes pasa a ser un paso; lo que se había deshecho ya no se puede rehacer.
    if (starting) store.setState({ past: [...state.past, recorded].slice(-HISTORY_LIMIT), future: [] });
  });

  return {
    store,
    dispose: () => {
      clearTimeout(timer);
      clearTimeout(pause);
      unsubscribe();
      unsubscribeHistory();
      // Cerrar el tab = descartar los cambios sin guardar.
      removeDraft(store.getState().workflowPath);
    },
  };
}

// ─── Registro (tabId → store) ───

const flowStores = new Map<string, { store: FlowStoreApi; dispose: () => void }>();

function isFlowTab(tabId: string): boolean {
  const tab = getDefaultStore().get(tabsAtom).find((t) => t.id === tabId);
  return !!tab && resolveRoute(tab.path)?.meta.pattern === FLOW_ROUTE_PATTERN;
}

/** Store del flujo de un tab (se crea al primer acceso). */
export function getFlowStore(tabId: string): FlowStoreApi {
  let entry = flowStores.get(tabId);
  if (!entry) {
    entry = createFlowStore(isFlowTab(tabId));
    flowStores.set(tabId, entry);
  }
  return entry.store;
}

// Al cerrar un tab se libera su store.
onTabClosed((tabId) => {
  flowStores.get(tabId)?.dispose();
  flowStores.delete(tabId);
});

/** ¿El tab tiene cambios sin guardar? (no crea el store si no existe) */
export function isFlowTabDirty(tabId: string): boolean {
  const entry = flowStores.get(tabId);
  if (!entry) return false;
  const s = entry.store.getState();
  return s.loaded && snapshotOf(s) !== s.savedSnapshot;
}

/** ¿Ese archivo está abierto con cambios sin guardar? */
export function isFlowFileDirty(path: string): boolean {
  return [...flowStores].some(([tabId, { store }]) => store.getState().workflowPath === path && isFlowTabDirty(tabId));
}

/** Store del tab actual (para usar en `useEffect`/handlers sin suscribirse). */
export function useFlowStoreApi(): FlowStoreApi {
  return getFlowStore(useTabId());
}

/** Estado del flujo del tab actual. Admite selector. */
export function useFlowStore(): FlowState;
export function useFlowStore<T>(selector: (state: FlowState) => T): T;
export function useFlowStore<T>(selector?: (state: FlowState) => T) {
  const api = useFlowStoreApi();
  return useStore(api, selector ?? ((s: FlowState) => s as unknown as T));
}

/** `true` si el flujo de ese tab tiene cambios sin guardar (para el indicador del tab). */
export function useFlowDirty(tabId: string): boolean {
  return useStore(getFlowStore(tabId), (s) => s.loaded && snapshotOf(s) !== s.savedSnapshot);
}

/** Aplica `fn` a todos los stores que tienen cargado ese workflow (aunque su tab esté en segundo plano). */
function forEachStoreOf(workflowId: string, fn: (store: FlowStoreApi) => void) {
  for (const { store } of flowStores.values()) {
    if (store.getState().workflowId === workflowId) fn(store);
  }
}

// Setup global Tauri listeners outside of components to avoid re-renders or multiple bounds
let initializedListeners = false;
export const setupFlowListeners = async () => {
  if (initializedListeners) return;
  initializedListeners = true;

  await api.events.listen<NodeExecutionEvent>('workflow://node-status', (event) => {
    const payload = event.payload;
    const statusStr = typeof payload.status === 'string' ? (payload.status as string).toLowerCase() as NodeStatus : 'pending';
    forEachStoreOf(payload.workflow_id, (store) =>
      store.getState().updateNodeStatus({ ...payload, status: statusStr }));
  });

  await api.events.listen<WorkflowExecutionEvent>('workflow://status', (event) => {
    const payload = event.payload;
    const statusStr = typeof payload.status === 'string' ? (payload.status as string).toLowerCase() as NodeStatus : 'pending';

    const terminal = statusStr === 'success' || statusStr === 'error' || statusStr === 'cancelled';
    forEachStoreOf(payload.workflow_id, async (store) => {
      if (statusStr === 'running') store.setState({ isExecuting: true, tested: false });
      if (!terminal) return;
      // Primero el historial: así la ejecución pasa de «En marcha» a guardada sin un hueco en medio.
      await Promise.all([store.getState().loadRuns(), store.getState().hydrateExecutionState()]);
      store.setState({ isExecuting: false, tested: false });
    });
  });

  await api.events.listen<{ workflow_id: string }>('workflow://started-tick', (event) => {
    forEachStoreOf(event.payload.workflow_id, (store) => {
      store.setState({ nodes: withoutResults(store.getState().nodes) });
    });
  });

  await api.events.listen<{ workflow_id: string, status: SchedulerStatus }>('workflow://scheduler-status', (event) => {
    const { workflow_id, status } = event.payload;

    forEachStoreOf(workflow_id, (store) => store.getState().hydrateExecutionState());

    if (status === 'expired') toast.info('El flujo programado expiró', { description: 'Llegó su fecha de expiración y se desprogramó.' });
    if (status === 'completed') toast.info('El flujo programado terminó', { description: 'Alcanzó su máximo de ejecuciones y se desprogramó.' });
  });

  await api.events.listen<{ path: string, metadata: WorkflowMetadata }>('workflow://metadata-updated', (event) => {
    const { path, metadata } = event.payload;
    for (const { store } of flowStores.values()) {
      if (store.getState().workflowPath === path) store.setState({ metadata });
    }
  });
};
