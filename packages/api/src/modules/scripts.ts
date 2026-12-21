import { invoke } from '@tauri-apps/api/core';
import type { ScriptParam } from '../types';

/** Nodos que ejecutan código: `script` o `program`. */
export type CodeNodeType = 'script' | 'program';

/** El permiso va ligado a lo que se ejecuta: si cambia, `allowed` vuelve a dar `false`. */
export const scripts = {
    allowed: (nodeType: CodeNodeType, config: Record<string, unknown>) =>
        invoke<boolean>('cmd_script_allowed', { nodeType, config }),
    allow: (nodeType: CodeNodeType, config: Record<string, unknown>) =>
        invoke<void>('cmd_script_allow', { nodeType, config }),
    /** Lo que recibe `main`. Falla si el código no la define. */
    params: (language: string, code: string) => invoke<ScriptParam[]>('cmd_script_params', { language, code }),
};
