import { api, type AiConfig } from '@flux/api';
import { claudeCodeModels } from '../claude-code';
import { anthropicModel, anthropicModels, anthropicSession } from './anthropic';
import { openAiCheck, openAiModels, openAiSession, type Endpoint } from './openai';
import type { ModelOption, ModelSession, SessionOptions } from './types';

export type * from './types';
export { ModelError } from './errors';

const BASES = {
    openrouter: 'https://openrouter.ai/api/v1',
    // Su modo compatible con OpenAI.
    gemini: 'https://generativelanguage.googleapis.com/v1beta/openai',
};

function endpoint(config: AiConfig): Endpoint {
    const base = config.provider === 'local' ? config.localUrl : BASES[config.provider as keyof typeof BASES];
    return { provider: config.provider, base: base.replace(/\/+$/, '') };
}

export function createSession(config: AiConfig, options: SessionOptions): ModelSession {
    return config.provider === 'anthropic' ? anthropicSession(options) : openAiSession(endpoint(config), options);
}

/** Los modelos que se pueden elegir con este proveedor. */
export async function listModels(config: AiConfig): Promise<ModelOption[]> {
    if (config.provider === 'anthropic') return anthropicModels();
    if (config.provider === 'claudeCode') return claudeCodeModels();
    return openAiModels(endpoint(config));
}

/** Comprueba que la key y el modelo responden. Devuelve cuánto tardó, en ms. */
export async function checkConnection(config: AiConfig, model: string): Promise<number> {
    const started = performance.now();
    // Con Claude Code basta con que tenga la sesión iniciada: probar el modelo gastaría del plan.
    if (config.provider === 'claudeCode') {
        if (!(await api.ai.claudeCode.status()).loggedIn) throw new Error('Claude Code no tiene la sesión iniciada.');
    } else if (config.provider === 'anthropic') await anthropicModel(model);
    else await openAiCheck(endpoint(config), model);
    return Math.round(performance.now() - started);
}
