import { invoke } from '@tauri-apps/api/core';
import type { NodeRoundRecord, RunDetail, RunRecord } from '../types';

/** Historial de ejecuciones (más recientes primero). */
export const runs = {
  list: (workflowId?: string, limit?: number) =>
    invoke<RunRecord[]>('cmd_list_runs', { workflowId: workflowId ?? null, limit: limit ?? null }),
  get: (runId: string) => invoke<RunDetail | null>('cmd_get_run', { runId }),
  /** Las vueltas guardadas de un nodo: las 100 primeras y, después, solo las que fallan. Vacío si no se repite. */
  rounds: (runId: string, nodeId: string) => invoke<NodeRoundRecord[]>('cmd_node_rounds', { runId, nodeId }),
  /** Borra el historial (los runs en curso se conservan). Devuelve cuántos se borraron. */
  clear: (workflowId?: string) => invoke<number>('cmd_clear_runs', { workflowId: workflowId ?? null }),
};
