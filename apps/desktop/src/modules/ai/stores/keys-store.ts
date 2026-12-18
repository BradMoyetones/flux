import { create } from 'zustand';
import { api, type AiProvider } from '@flux/api';

/** Qué proveedores tienen key. La key está en el llavero y nunca llega aquí. */
interface KeysState {
    keys: AiProvider[];
    loaded: boolean;
    load: () => Promise<void>;
    save: (provider: AiProvider, key: string) => Promise<void>;
    remove: (provider: AiProvider) => Promise<void>;
}

export const useKeysStore = create<KeysState>((set) => ({
    keys: [],
    loaded: false,
    load: async () => set({ keys: await api.ai.keys(), loaded: true }),
    save: async (provider, key) => set({ keys: await api.ai.saveKey(provider, key) }),
    remove: async (provider) => set({ keys: await api.ai.deleteKey(provider) }),
}));

/** Puede hablar con este proveedor: tiene key o no la necesita. */
export const isReady = (provider: AiProvider, keys: AiProvider[]) => provider === 'local' || keys.includes(provider);
