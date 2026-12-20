import { api } from '@flux/api';

export const isMac = () => api.system.platform() === 'macos';

/** Un atajo como se escribe en este sistema: `shortcut('S')` es ⌘S o Ctrl+S. */
export const shortcut = (key: string) => (isMac() ? `⌘${key}` : `Ctrl+${key}`);
export const shiftShortcut = (key: string) => (isMac() ? `⇧⌘${key}` : `Ctrl+Mayús+${key}`);
export const deleteKey = () => (isMac() ? '⌫' : 'Supr');

export const revealLabel = () => (isMac() ? 'Mostrar en Finder' : 'Mostrar en la carpeta');
