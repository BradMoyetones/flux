import { invoke } from '@tauri-apps/api/core';
import type { AppConfig, ConfigPatch, GlobalVariable } from '../types';

/** Evento que emite el backend cada vez que la configuración cambia (payload: `AppConfig`). */
export const CONFIG_CHANGED_EVENT = 'config://changed';

export const config = {
  getConfig: () => invoke<AppConfig>('cmd_get_config'),
  /** Única vía de escritura de la configuración. Devuelve la config resultante. */
  patchConfig: (patch: ConfigPatch) => invoke<AppConfig>('cmd_patch_config', { patch }),
  /** Zonas horarias IANA disponibles. */
  listTimezones: () => invoke<string[]>('cmd_list_timezones'),
  /** Las variables, sin el valor de las secretas. */
  listVariables: () => invoke<GlobalVariable[]>('cmd_list_variables'),
  /** Crea una variable o, con `previous`, cambia la que tenía ese nombre. Devuelve la lista resultante. */
  saveVariable: (variable: GlobalVariable, previous?: string) =>
    invoke<GlobalVariable[]>('cmd_save_variable', { variable, previous: previous ?? null }),
  deleteVariable: (key: string) => invoke<GlobalVariable[]>('cmd_delete_variable', { key }),
  factoryReset: (restart: boolean = false) => invoke<void>('cmd_factory_reset', { restart }),
};
