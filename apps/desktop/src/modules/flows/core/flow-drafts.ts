import { toast } from 'sonner';
import { api } from '@flux/api';

import { docToState, snapshotOf, stateToDoc, workflowToDoc, type FlowDoc } from './flow-document';
import type { FlowStoreApi } from './flow-state';

// Borradores: los cambios sin guardar sobreviven a un reinicio de la app. Solo se
// restauran si el archivo en disco sigue igual que cuando se escribió el borrador.
const DRAFT_PREFIX = 'flux.draft.v1:';
const DRAFT_DEBOUNCE_MS = 600;

interface Draft {
    base: string;
    doc: FlowDoc;
    /** El formato en que está. Los borradores de antes de guardarlo son de la 2. */
    version?: number;
}

/**
 * El borrador en el formato del archivo tal como se abre ahora. Pasa siempre por el backend: aunque el
 * archivo no cambie de versión, la de algún tipo de nodo puede haber cambiado.
 */
async function upgradeDraft(draft: Draft, version: number | undefined): Promise<Draft> {
    const schemaVersion = draft.version ?? 2;
    const upgrade = async (doc: object) =>
        workflowToDoc(await api.workflows.upgradeWorkflow({ ...doc, schemaVersion }));
    const [base, doc] = await Promise.all([upgrade(JSON.parse(draft.base)), upgrade(draft.doc)]);
    return { base: snapshotOf(docToState(base)), doc, version };
}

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
    try {
        localStorage.setItem(DRAFT_PREFIX + path, JSON.stringify(draft));
    } catch {
        /* cuota llena: se ignora */
    }
}

export function removeDraft(path: string | undefined) {
    if (!path) return;
    try {
        localStorage.removeItem(DRAFT_PREFIX + path);
    } catch {
        /* noop */
    }
}

/** Guarda en segundo plano los cambios sin guardar del flujo de un tab. Sin `enabled`, no hace nada. */
export function flowDrafts(store: FlowStoreApi, enabled: boolean) {
    // El formato del archivo abierto: con él se sabe si un borrador viejo hay que convertirlo.
    let version: number | undefined;
    let timer: ReturnType<typeof setTimeout> | undefined;

    // Lo borra cuando el documento vuelve a coincidir con el disco.
    const unsubscribe = enabled
        ? store.subscribe((state) => {
              if (!state.loaded || !state.workflowPath) return;
              clearTimeout(timer);
              timer = setTimeout(() => {
                  const s = store.getState();
                  if (!s.loaded || !s.workflowPath) return;
                  if (snapshotOf(s) === s.savedSnapshot) removeDraft(s.workflowPath);
                  else writeDraft(s.workflowPath, { base: s.savedSnapshot, doc: stateToDoc(s), version });
              }, DRAFT_DEBOUNCE_MS);
          })
        : () => {};

    return {
        /** Recién abierto el archivo: pone lo que quedó sin guardar de una sesión anterior, si el disco no cambió. */
        restore: async (path: string, base: string, name: string, schemaVersion: number | undefined) => {
            version = schemaVersion;
            if (!enabled) return;
            const saved = readDraft(path);
            const draft =
                saved &&
                (await upgradeDraft(saved, schemaVersion).catch((e) => {
                    console.error('No se pudo leer el borrador:', e);
                    return undefined;
                }));
            if (draft && draft.base === base) {
                const restored = docToState(draft.doc);
                if (snapshotOf(restored) !== base) {
                    store.setState(restored);
                    // Con id, el aviso de un archivo no se repite aunque se restaure dos veces.
                    toast.info('Se restauraron cambios sin guardar', { id: `draft:${path}`, description: name });
                }
            } else if (saved) {
                removeDraft(path);
            }
        },
        dispose: () => {
            clearTimeout(timer);
            unsubscribe();
        },
    };
}
