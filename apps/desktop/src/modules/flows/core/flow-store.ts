import { createStore } from 'zustand/vanilla';
import { getDefaultStore } from 'jotai';

import { FLOW_ROUTE_PATTERN, resolveRoute } from '@/shared/router/route-meta';
import { onTabClosed, tabsAtom } from '@/shared/state/tabs';
import { snapshotOf } from './flow-document';
import { flowDrafts, removeDraft } from './flow-drafts';
import { editActions } from './flow-edit';
import { fileActions } from './flow-file';
import { flowHistory } from './flow-history';
import { runActions } from './flow-run';
import type { FlowState, FlowStoreApi } from './flow-state';

/** El store del flujo de un tab, con su deshacer y, si `enableDrafts`, sus borradores. */
function createFlowStore(enableDrafts: boolean): { store: FlowStoreApi; dispose: () => void } {
    let history!: ReturnType<typeof flowHistory>;
    let drafts!: ReturnType<typeof flowDrafts>;

    const store = createStore<FlowState>((set, get, api) => {
        history = flowHistory(api);
        drafts = flowDrafts(api, enableDrafts);
        return {
            workflowId: crypto.randomUUID(),
            workflowName: 'Flujo',
            originalWorkflowName: 'Flujo',
            description: '',
            inputs: [],
            overlap: 'skip',
            nodes: [],
            edges: [],
            notes: [],
            isExecuting: false,
            tested: false,
            schedule: null,
            runs: [],
            loaded: false,
            savedSnapshot: '',
            savedRunningAlone: false,
            past: [],
            future: [],
            ...history.actions,
            ...editActions(set, get),
            ...runActions(set, get),
            ...fileActions(set, get, { resetHistory: history.reset, restoreDraft: drafts.restore }),
        };
    });

    return {
        store,
        dispose: () => {
            drafts.dispose();
            history.dispose();
            // Cerrar el tab = descartar los cambios sin guardar.
            removeDraft(store.getState().workflowPath);
        },
    };
}

// ─── Registro (tabId → store): un store por tab, no uno global ───

const flowStores = new Map<string, { store: FlowStoreApi; dispose: () => void }>();

function isFlowTab(tabId: string): boolean {
    const tab = getDefaultStore()
        .get(tabsAtom)
        .find((t) => t.id === tabId);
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

/** El tab en el que está abierto ese flujo. */
export const tabOf = (store: FlowStoreApi) => [...flowStores].find(([, entry]) => entry.store === store)?.[0];

/** El documento tiene cambios sin guardar. */
export const isDirty = (s: FlowState) => s.loaded && snapshotOf(s) !== s.savedSnapshot;

/** ¿El tab tiene cambios sin guardar? (no crea el store si no existe) */
export function isFlowTabDirty(tabId: string): boolean {
    const entry = flowStores.get(tabId);
    return !!entry && isDirty(entry.store.getState());
}

/** ¿Ese archivo está abierto con cambios sin guardar? */
export function isFlowFileDirty(path: string): boolean {
    return [...flowStores.values()].some(
        ({ store }) => store.getState().workflowPath === path && isDirty(store.getState())
    );
}

/** Todos los stores abiertos, aunque su tab esté en segundo plano. */
export function openFlowStores(): FlowStoreApi[] {
    return [...flowStores.values()].map((entry) => entry.store);
}
