import { invoke } from '@tauri-apps/api/core';
import type { WhatsAppAccount, WhatsAppChat } from '../types';

/** Evento con todas las cuentas cada vez que alguna cambia (payload: `WhatsAppAccount[]`). */
export const WHATSAPP_ACCOUNTS_EVENT = 'whatsapp://accounts';

export const whatsapp = {
  listAccounts: () => invoke<WhatsAppAccount[]>('cmd_wa_list_accounts'),
  /** Conecta la cuenta. Si no tiene teléfono vinculado, su estado pasa a `awaiting_qr`. */
  start: (account: string) => invoke<void>('cmd_wa_start', { account }),
  stop: (account: string) => invoke<void>('cmd_wa_stop', { account }),
  /** Devuelve `false` si se borró pero WhatsApp no confirmó que el teléfono quedara desvinculado. */
  remove: (account: string) => invoke<boolean>('cmd_wa_remove', { account }),
  contacts: (account: string) => invoke<WhatsAppChat[]>('cmd_wa_contacts', { account }),
  groups: (account: string) => invoke<WhatsAppChat[]>('cmd_wa_groups', { account }),
};
