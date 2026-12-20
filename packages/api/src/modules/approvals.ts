import { invoke } from '@tauri-apps/api/core';
import type { Approval } from '../types';

/** Los permisos que faltan por responder (`Approval[]`), cada vez que cambian. */
export const APPROVALS_EVENT = 'approvals://changed';

export const approvals = {
  list: () => invoke<Approval[]>('cmd_list_approvals'),
  /** `false` si ya nadie esperaba esa respuesta. */
  answer: (id: string, allowed: boolean) => invoke<boolean>('cmd_answer_approval', { id, allowed }),
};
