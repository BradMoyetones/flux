import { invoke } from '@tauri-apps/api/core';
import type { NewOauthAccess } from '../types';

/** Los accesos están en la configuración (`AppConfig.oauth`): lo que cambia aquí llega por `config://changed`. */
export const oauth = {
    /** Termina cuando hay un token: con una cuenta, cuando la persona acepta en el navegador. */
    connect: (access: NewOauthAccess) => invoke<void>('cmd_oauth_connect', { access }),
    cancel: () => invoke<void>('cmd_oauth_cancel'),
    remove: (name: string) => invoke<void>('cmd_oauth_remove', { name }),
};
