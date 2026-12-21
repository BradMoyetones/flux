import { api } from '@flux/api';

export const isMac = () => api.system.platform() === 'macos';

/** Se está escribiendo: un campo, un texto editable o un editor (CodeMirror). */
export const isTyping = (target: EventTarget | null) =>
    target instanceof HTMLElement && (target.isContentEditable || /^(INPUT|TEXTAREA|SELECT)$/.test(target.tagName));

export const revealLabel = () => (isMac() ? 'Mostrar en Finder' : 'Mostrar en la carpeta');
