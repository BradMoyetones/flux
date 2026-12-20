import { invoke } from '@tauri-apps/api/core';
import type { Workflow } from '../types';

export const scheduler = {
  scheduleWorkflow: (workflow: Workflow) => invoke<void>('cmd_schedule_workflow', { workflow }),
  unscheduleWorkflow: (workflowId: string) => invoke<void>('cmd_unschedule_workflow', { workflowId }),
  /** Cuándo saltaría un nodo «Horario» con esa configuración (`null`: nunca). Falla si no es válida. */
  nextRun: (config: Record<string, unknown>) => invoke<string | null>('cmd_next_run', { config }),
};
