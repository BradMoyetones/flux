import { FolderOpen, Trash2, Workflow } from 'lucide-react';
import { api } from '@flux/api';
import type { Action } from '@/components/actions';
import { confirmAction } from '@/components/confirm-dialog';
import { flowTabPath } from '@/shared/router/route-meta';
import { tabActions } from '@/shared/state/tabs';
import { revealLabel } from '@/shared/utils/platform';
import { useHomeStore } from '../stores/home-store';

/** Lo que se puede hacer con el archivo de un flujo, esté abierto o no. */
export const fileActions = (flow: { name: string; path: string }): Action[] => [
    { label: revealLabel(), icon: FolderOpen, run: () => api.system.reveal(flow.path).catch(console.error) },
    '-',
    {
        label: 'Eliminar flujo',
        icon: Trash2,
        destructive: true,
        run: async () => {
            const ok = await confirmAction({
                title: `Eliminar «${flow.name}»`,
                message: 'El archivo se moverá a la papelera del sistema.',
                action: 'Eliminar',
            });
            if (ok) await useHomeStore.getState().deleteFlow(flow.path);
        },
    },
];

export const openFlow = (path: string) => tabActions.open(flowTabPath(path));

/** Las acciones de un flujo en Inicio. */
export const flowActions = (flow: { name: string; path: string }): Action[] => [
    { label: 'Abrir', icon: Workflow, run: () => openFlow(flow.path) },
    ...fileActions(flow),
];
