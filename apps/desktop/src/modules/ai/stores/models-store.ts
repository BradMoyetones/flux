import { useEffect } from 'react';
import { create } from 'zustand';
import type { AiConfig } from '@flux/api';
import { errorMessage } from '@/shared/utils/error-message';
import { listModels, type ModelOption } from '../core/model';

interface ModelList {
    models: ModelOption[];
    loading: boolean;
    error?: string;
}

/** Los modelos de cada proveedor, pedidos una vez por sesión. */
const useStore = create<Record<string, ModelList>>(() => ({}));

const keyOf = (config: AiConfig) => (config.provider === 'local' ? `local|${config.localUrl}` : config.provider);

export async function loadModels(config: AiConfig) {
    const key = keyOf(config);
    useStore.setState({ [key]: { models: useStore.getState()[key]?.models ?? [], loading: true } });
    try {
        useStore.setState({ [key]: { models: await listModels(config), loading: false } });
    } catch (error) {
        useStore.setState({ [key]: { models: [], loading: false, error: errorMessage(error) } });
    }
}

/** Los ya pedidos, fuera de React. */
export const modelsOf = (config: AiConfig): ModelOption[] => useStore.getState()[keyOf(config)]?.models ?? [];

/** `enabled`: solo se piden cuando ya se puede hablar con el proveedor. */
export function useModels(config: AiConfig, enabled: boolean): ModelList {
    const key = keyOf(config);
    const list = useStore((s) => s[key]);
    useEffect(() => {
        if (enabled && !useStore.getState()[key]) loadModels(config);
    }, [enabled, key]); // eslint-disable-line react-hooks/exhaustive-deps -- `key` ya resume la config que importa
    return list ?? { models: [], loading: enabled };
}
