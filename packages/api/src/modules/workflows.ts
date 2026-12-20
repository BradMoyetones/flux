import { invoke } from '@tauri-apps/api/core';
import type { OpenedWorkflow, Workflow, WorkflowChoice, WorkflowSummary, Workspace } from '../types';

export const workflows = {
  getWorkspaces: () => invoke<Workspace[]>('cmd_get_workspaces'),
  addWorkspace: (path: string) => invoke<WorkflowSummary[]>('cmd_add_workspace', { path }),
  removeWorkspace: (path: string) => invoke<void>('cmd_remove_workspace', { path }),
  openWorkspace: (path: string) => invoke<void>('cmd_open_workspace', { path }),
  /** Lo que hay en el índice, sin leer las carpetas. */
  scanWorkspaces: () => invoke<WorkflowSummary[]>('cmd_scan_workflows'),
  /** Los que se pueden ejecutar desde otro, con lo que pide cada uno. Lee los archivos. */
  choices: () => invoke<WorkflowChoice[]>('cmd_workflow_choices'),
  /** Vuelve a leer las carpetas. */
  resyncWorkspaces: () => invoke<WorkflowSummary[]>('cmd_resync_workspaces'),
  /** Crea un flujo vacío y devuelve su ruta. */
  createWorkflow: (workspace: string) => invoke<string>('cmd_create_workflow', { workspace }),
  saveWorkflow: (path: string, workflow: Workflow) => invoke<void>('cmd_save_workflow', { path, workflow }),
  getWorkflow: (path: string) => invoke<OpenedWorkflow>('cmd_get_workflow', { path }),
  /** Lleva al formato actual un flujo que no está en un archivo. `file.schemaVersion` dice en cuál está. */
  upgradeWorkflow: (file: object) => invoke<Workflow>('cmd_upgrade_workflow', { file }),
  /** Mueve el archivo a la papelera y lo quita de la lista. Devuelve si el archivo estaba. */
  deleteWorkflow: (path: string) => invoke<boolean>('cmd_delete_workflow', { path }),
  renameWorkflow: (oldPath: string, newName: string) => invoke<string>('cmd_rename_workflow', { oldPath, newName }),
};
