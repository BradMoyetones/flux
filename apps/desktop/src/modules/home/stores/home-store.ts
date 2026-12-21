import { create } from 'zustand';
import { persist } from 'zustand/middleware';
import { toast } from 'sonner';
import { api, type WorkflowSummary, type Workspace } from '@flux/api';
import { removeDraft } from '@/modules/flows/core/flow-drafts';
import { flowTabPath } from '@/shared/router/route-meta';
import { tabActions } from '@/shared/state/tabs';
import { errorMessage } from '@/shared/utils/error-message';

export type ViewMode = 'list' | 'grid';
export type SortMode = 'recent' | 'name';

interface HomeStore {
    workspaces: Workspace[];
    workflows: WorkflowSummary[];
    /** Por qué no se pudo leer la lista. */
    error: string | null;
    /** Carpeta elegida; `null`: todas. */
    selected: string | null;
    query: string;
    view: ViewMode;
    sort: SortMode;
    /** El flujo recién creado, mientras se le pone nombre en su pestaña. */
    naming: string | null;

    /** Lee el índice. Con `folders`, vuelve a leer antes las carpetas. */
    load: (options?: { folders?: boolean }) => Promise<void>;
    /** Crea un flujo vacío y lo abre. Sin carpeta, usa la primera; si no hay ninguna, la pide. */
    createFlow: (workspace?: string) => Promise<void>;
    deleteFlow: (path: string) => Promise<void>;
    /** Pide una carpeta y la añade. */
    addWorkspace: () => Promise<string | undefined>;
    removeWorkspace: (path: string) => Promise<void>;
}

export const useHomeStore = create<HomeStore>()(
    persist(
        (set, get) => {
            /** Todo lo que falla aquí se le dice al usuario: son acciones suyas. */
            const attempt = async (failure: string, action: () => Promise<void>) => {
                try {
                    await action();
                } catch (error) {
                    toast.error(failure, { description: errorMessage(error) });
                }
            };

            return {
                workspaces: [],
                workflows: [],
                error: null,
                selected: null,
                query: '',
                view: 'list',
                sort: 'recent',
                naming: null,

                load: async (options) => {
                    try {
                        const [workspaces, workflows] = await Promise.all([
                            api.workflows.getWorkspaces(),
                            options?.folders ? api.workflows.resyncWorkspaces() : api.workflows.scanWorkspaces(),
                        ]);
                        set({ workspaces, workflows, error: null });
                    } catch (error) {
                        set({ error: errorMessage(error) });
                    }
                },

                createFlow: (workspace) =>
                    attempt('No se pudo crear el flujo', async () => {
                        const folder =
                            workspace ?? get().workspaces.find((w) => !w.error)?.path ?? (await get().addWorkspace());
                        if (!folder) return;
                        const path = await api.workflows.createWorkflow(folder);
                        await get().load();
                        set({ naming: path });
                        tabActions.open(flowTabPath(path));
                    }),

                deleteFlow: (path) =>
                    attempt('No se pudo eliminar el flujo', async () => {
                        const found = await api.workflows.deleteWorkflow(path);
                        tabActions.forget(flowTabPath(path));
                        // Cerrar la pestaña no lo borra si no se había visitado, y volvería en otro con ese nombre.
                        removeDraft(path);
                        await get().load();
                        if (found) toast.success('El archivo está en la papelera');
                        else toast.info('Se quitó de la lista', { description: 'El archivo ya no estaba en su carpeta.' });
                    }),

                addWorkspace: async () => {
                    let added: string | undefined;
                    await attempt('No se pudo añadir la carpeta', async () => {
                        const path = await api.dialog.open({
                            directory: true,
                            multiple: false,
                            title: 'Elige una carpeta para tus flujos',
                        });
                        if (!path) return;
                        await api.workflows.addWorkspace(path);
                        await get().load();
                        set({ selected: path });
                        added = path;
                    });
                    return added;
                },

                removeWorkspace: (path) =>
                    attempt('No se pudo quitar la carpeta', async () => {
                        await api.workflows.removeWorkspace(path);
                        set({ selected: null });
                        await get().load();
                    }),
            };
        },
        {
            // Solo cómo se ve la lista: lo demás se lee del disco al abrir.
            name: 'flux.home.v1',
            partialize: ({ view, sort }) => ({ view, sort }),
            merge: (saved, current) => {
                const { view, sort } = (saved ?? {}) as Partial<HomeStore>;
                return {
                    ...current,
                    view: view === 'grid' ? 'grid' : 'list',
                    sort: sort === 'name' ? 'name' : 'recent',
                };
            },
        }
    )
);

let started = false;

/** Primera lectura y, desde ahí, al día con lo que se ejecuta y se programa. */
export function startHome() {
    if (started) return;
    started = true;
    const { load } = useHomeStore.getState();
    // Primero lo que ya se sabe; leer las carpetas puede tardar.
    load().then(() => load({ folders: true }));
    for (const event of ['workflow://status', 'workflow://scheduler-status']) {
        api.events.listen(event, () => load()).catch(console.error);
    }
}

/** Una carpeta se llama como la última parte de su ruta. */
export const workspaceName = (path: string) => path.split(/[/\\]/).filter(Boolean).pop() || path;
