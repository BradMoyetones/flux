import { toast } from 'sonner';
import { api } from '@flux/api';

import { errorMessage } from '@/shared/utils/error-message';
import { buildWorkflow, docToState, snapshotOf, workflowToDoc } from './flow-document';
import { removeDraft } from './flow-drafts';
import type { FlowState, GetFlow, SetFlow } from './flow-state';
import { runsAlone } from './triggers';

interface FileDeps {
    /** Lo que se abre del disco empieza el historial de deshacer. */
    resetHistory: (snapshot: string) => void;
    /** Pone lo que quedó sin guardar de una sesión anterior. */
    restoreDraft: (path: string, base: string, name: string, schemaVersion: number | undefined) => Promise<void>;
}

/** Abrir el `.flux` y guardarlo. */
export function fileActions(
    set: SetFlow,
    get: GetFlow,
    deps: FileDeps
): Pick<FlowState, 'loadWorkflow' | 'saveWorkflow'> {
    return {
        loadWorkflow: async (filePath, options) => {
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
                    savedRunningAlone: runsAlone(doc.nodes),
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
                deps.resetHistory(base);
                await deps.restoreDraft(filePath, base, doc.name, workflow.schemaVersion);
            } catch (err) {
                console.error('Failed to load workflow', err);
                set({ loadError: errorMessage(err), loaded: false });
            }
        },

        saveWorkflow: async (currentPath) => {
            const state = get();
            const startPath = currentPath ?? state.workflowPath;
            if (!startPath) return undefined;

            let pathToSave = startPath;
            // El nombre del archivo sigue al del flujo.
            if (state.workflowName !== state.originalWorkflowName) {
                try {
                    pathToSave = await api.workflows.renameWorkflow(startPath, state.workflowName);
                    // Así el siguiente guardado no vuelve a renombrar.
                    set({ originalWorkflowName: state.workflowName });
                } catch (err) {
                    console.error('Failed to rename workflow', err);
                    throw err;
                }
            }

            try {
                await api.workflows.saveWorkflow(pathToSave, buildWorkflow(state, pathToSave));
            } catch (e) {
                console.error('Save failed', e);
                throw e;
            }
            removeDraft(startPath);
            removeDraft(pathToSave);
            // Lo que se haya cambiado mientras se guardaba sigue sin guardar.
            set({
                workflowPath: pathToSave,
                savedSnapshot: snapshotOf(state),
                savedRunningAlone: runsAlone(state.nodes),
            });

            // Guardar un flujo que empieza solo lo activa; uno en pausa sigue en pausa.
            const wasActive = state.schedule !== null;
            if (runsAlone(state.nodes)) {
                if (wasActive || !state.savedRunningAlone) {
                    // Si no se pudo, no está en pausa: se vuelve a intentar al guardar lo corregido.
                    const done = await get().setActive(true);
                    if (!done && !wasActive) set({ savedRunningAlone: false });
                }
            } else if (wasActive) {
                await get().setActive(false);
            }
            return pathToSave;
        },
    };
}
