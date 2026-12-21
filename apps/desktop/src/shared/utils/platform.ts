import { api } from '@flux/api';

export const isMac = () => api.system.platform() === 'macos';

/** Un atajo como se escribe en este sistema: `shortcut('S')` es ⌘S o Ctrl+S. */
export const shortcut = (key: string) => (isMac() ? `⌘${key}` : `Ctrl+${key}`);
export const shiftShortcut = (key: string) => (isMac() ? `⇧⌘${key}` : `Ctrl+Mayús+${key}`);
export const deleteKey = () => (isMac() ? '⌫' : 'Supr');

/** Se está escribiendo: un campo, un texto editable o un editor (CodeMirror). */
export const isTyping = (target: EventTarget | null) =>
    target instanceof HTMLElement && (target.isContentEditable || /^(INPUT|TEXTAREA|SELECT)$/.test(target.tagName));

export const revealLabel = () => (isMac() ? 'Mostrar en Finder' : 'Mostrar en la carpeta');
