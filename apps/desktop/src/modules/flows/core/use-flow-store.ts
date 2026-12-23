import { useRef } from 'react';
import { useStore } from 'zustand';

import { useTabId } from '@/shared/state/tab-context';
import type { AppNode } from './flow-document';
import type { FlowState, FlowStoreApi } from './flow-state';
import { getFlowStore, isDirty } from './flow-store';

export type { FlowState, FlowStoreApi } from './flow-state';
export { getFlowStore, isFlowFileDirty, isFlowTabDirty } from './flow-store';
export { setupFlowListeners } from './flow-listeners';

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

/** ¿Los mismos nodos con lo mismo dentro, aunque se hayan movido o elegido? */
export const sameContent = (a: AppNode[], b: AppNode[]) =>
    a === b ||
    (a.length === b.length && a.every((n, i) => n.id === b[i].id && n.type === b[i].type && n.data === b[i].data));

/**
 * Los nodos por lo que son, no por dónde están: arrastrarlos no vuelve a dibujar a quien los lee.
 * Su `position` y su `selected` pueden ser viejos; quien los necesite, que use `useFlowStore`.
 */
export function useNodesContent(): AppNode[] {
    const last = useRef<AppNode[]>([]);
    return useFlowStore((s) => (sameContent(last.current, s.nodes) ? last.current : (last.current = s.nodes)));
}

/** `true` si el flujo de ese tab tiene cambios sin guardar (para el indicador del tab). */
export function useFlowDirty(tabId: string): boolean {
    return useStore(getFlowStore(tabId), isDirty);
}
