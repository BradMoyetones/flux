import { convertFileSrc, invoke } from '@tauri-apps/api/core';
import { platform, type } from '@tauri-apps/plugin-os';

import { getCurrentWindow } from '@tauri-apps/api/window';
import type { LogLine } from '../types';

/** Líneas nuevas de la consola (payload: `LogLine[]`). */
export const LOG_EVENT = 'log://lines';

export const window = {
  getCurrentWindow,
  minimize: () => invoke<void>('minimize_window'),
  close: () => invoke<void>('close_window'),
  closeSplashscreen: () => invoke<void>('close_splashscreen'),
  toggleFullscreen: () => invoke<void>('toggle_fullscreen'),
  setRunInBackground: (runInBackground: boolean) => invoke<void>('set_run_in_background', { runInBackground }),
  getTerminalHistory: () => invoke<LogLine[]>('cmd_get_terminal_history'),
};

export const system = {
  platform: () => platform(),
  type: () => type(),
  /** La dirección desde la que se ve una página, sin scripts y con su propio CSP. */
  preview: async (html: string) => convertFileSrc(String(await invoke<number>('cmd_preview_html', { html })), 'flux-preview'),
  /** Pregunta dónde y guarda un archivo, con el texto o con lo que hay en él si es base64. `false` si no se eligió. */
  saveFile: (name: string, content: string, base64 = false) => invoke<boolean>('cmd_save_file', { name, content, base64 }),
  /** Abre un enlace en el navegador del sistema. */
  openUrl: (url: string) => invoke<void>('plugin:opener|open_url', { url }),
  /** Muestra un archivo en el explorador del sistema. */
  reveal: (path: string) => invoke<void>('plugin:opener|reveal_item_in_dir', { paths: [path] }),
};
