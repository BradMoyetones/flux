import { invoke } from '@tauri-apps/api/core';
import type { GoogleService } from '../types';

/** Las cuentas están en la configuración (`AppConfig.google`): lo que cambia aquí llega por `config://changed`. */
export const google = {
  /** La app de Google Cloud de la persona. Sin `clientSecret` se queda el que había. */
  setup: (clientId: string, clientSecret: string) => invoke<void>('cmd_google_setup', { clientId, clientSecret }),
  /** Abre el navegador y termina cuando la persona acepta. Devuelve el correo de la cuenta. */
  connect: (services: GoogleService[], account?: string) => invoke<string>('cmd_google_connect', { services, account }),
  cancel: () => invoke<void>('cmd_google_cancel'),
  disconnect: (account: string, service: GoogleService) => invoke<void>('cmd_google_disconnect', { account, service }),
};
