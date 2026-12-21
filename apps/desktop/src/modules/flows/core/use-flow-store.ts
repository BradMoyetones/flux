import { useStore } from 'zustand';

import { useTabId } from '@/shared/state/tab-context';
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

/** `true` si el flujo de ese tab tiene cambios sin guardar (para el indicador del tab). */
export function useFlowDirty(tabId: string): boolean {
    return useStore(getFlowStore(tabId), isDirty);
}
