import { invoke } from '@tauri-apps/api/core';
import type { NodeRoundRecord, RunDetail, RunRecord } from '../types';

/** Historial de ejecuciones (más recientes primero). */
export const runs = {
  list: (workflowId?: string, limit?: number) =>
    invoke<RunRecord[]>('cmd_list_runs', { workflowId: workflowId ?? null, limit: limit ?? null }),
  get: (runId: string) => invoke<RunDetail | null>('cmd_get_run', { runId }),
  /** Las vueltas guardadas de un nodo: las 100 primeras y, después, solo las que fallan. Vacío si no se repite. */
  rounds: (runId: string, nodeId: string) => invoke<NodeRoundRecord[]>('cmd_node_rounds', { runId, nodeId }),
  /**
   * Lo que recibió y devolvió un nodo, entero, si se enseña recortado: sin `run`, lo último que hizo. `null` si ya no
   * se conserva: solo está lo de la última ejecución de cada flujo, mientras Flux siga abierto.
   */
  whole: async (workflowId: string, nodeId: string, run?: { id: string; round?: number[] }) => {
    const whole = await invoke<{ input: string | null; output: string | null } | null>('cmd_whole_result', {
      workflowId,
      nodeId,
      runId: run?.id ?? null,
      round: run?.round ?? null,
    });
    const read = (text: string | null): unknown => (text === null ? undefined : JSON.parse(text));
    return whole && { input: read(whole.input), output: read(whole.output) };
  },
  /** Borra el historial (los runs en curso se conservan). Devuelve cuántos se borraron. */
  clear: (workflowId?: string) => invoke<number>('cmd_clear_runs', { workflowId: workflowId ?? null }),
};
