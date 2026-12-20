import { create } from 'zustand';
import { api, type AiConfig, type AiProvider, type ClaudeCodeStatus } from '@flux/api';
import { PROVIDERS } from '../core/providers';

/** Qué proveedores tienen key, y si Claude Code está listo. La key está en el llavero y nunca llega aquí. */
interface KeysState {
    keys: AiProvider[];
    loaded: boolean;
    /** `undefined` mientras se comprueba. */
    claudeCode?: ClaudeCodeStatus;
    load: () => Promise<void>;
    save: (provider: AiProvider, key: string) => Promise<void>;
    remove: (provider: AiProvider) => Promise<void>;
    /** Vuelve a mirar si Claude Code está instalado y con sesión (tarda un segundo: lanza `claude`). */
    checkClaudeCode: () => Promise<ClaudeCodeStatus>;
}

export const useKeysStore = create<KeysState>((set, get) => ({
    keys: [],
    loaded: false,
    load: async () => {
        set({ keys: await api.ai.keys(), loaded: true });
        get().checkClaudeCode().catch(console.error);
    },
    save: async (provider, key) => set({ keys: await api.ai.saveKey(provider, key) }),
    remove: async (provider) => set({ keys: await api.ai.deleteKey(provider) }),
    checkClaudeCode: async () => {
        const claudeCode = await api.ai.claudeCode.status();
        set({ claudeCode });
        return claudeCode;
    },
}));

/** Puede hablar con este proveedor: tiene key, no la necesita o (Claude Code) tiene la sesión iniciada. */
export const isReady = (provider: AiProvider, { keys, claudeCode }: Pick<KeysState, 'keys' | 'claudeCode'>) =>
    provider === 'local' || (provider === 'claudeCode' ? !!claudeCode?.loggedIn : keys.includes(provider));

/** Entre los que se puede cambiar. El local no pide key: cuenta si ya se usó alguna vez. */
export const readyProviders = (config: AiConfig, state: Pick<KeysState, 'keys' | 'claudeCode'>): AiProvider[] =>
    PROVIDERS.map((p) => p.id).filter((id) =>
        id === 'local' ? config.provider === 'local' || !!config.models.local : isReady(id, state)
    );
