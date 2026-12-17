import { invoke } from '@tauri-apps/api/core';
import type { Trigger, Workflow } from '../types';

export const scheduler = {
  scheduleWorkflow: (workflow: Workflow) => invoke<void>('cmd_schedule_workflow', { workflow }),
  unscheduleWorkflow: (workflowId: string) => invoke<void>('cmd_unschedule_workflow', { workflowId }),
  /** Cuándo se ejecutaría con este trigger (`null`: nunca). Falla si no es válido. */
  nextRun: (trigger: Trigger) => invoke<string | null>('cmd_next_run', { trigger }),
};
