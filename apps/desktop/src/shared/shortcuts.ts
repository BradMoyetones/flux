import { useEffect } from 'react';
import { useHotkeys } from '@mantine/hooks';
import { isMac, isTyping } from './utils/platform';

/**
 * Todos los atajos de Flux. De aquí salen la tecla que se escucha, la que enseña cada tooltip y la
 * lista de Ajustes › Atajos: para cambiar uno se cambia aquí, y uno nuevo se añade aquí y se
 * conecta con `useShortcuts` donde esté lo que hace.
 */
interface Shortcut {
    group: keyof typeof SHORTCUT_GROUPS;
    label: string;
    /** Como las escribe `useHotkeys`; `mod` es ⌘ en un Mac y Ctrl en lo demás. Se enseña la primera. */
    keys: string[];
    /** Lo que se enseña en vez de la primera. */
    show?: string;
    /**
     * Sin él, vale también al escribir y se adelanta al editor de código, pero no con algo abierto encima.
     * - `notTyping`: escribiendo, la tecla es del campo.
     * - `unhandled`: solo si nadie más la usó.
     * - `always`: también con un diálogo abierto, si nadie más la usó.
     */
    when?: 'notTyping' | 'unhandled' | 'always';
}

export const SHORTCUT_GROUPS = {
    app: 'En toda la aplicación',
    tabs: 'Pestañas',
    flow: 'Editor de flujos',
    canvas: 'Lienzo',
    writing: 'Al escribir',
};

export const SHORTCUTS = {
    // Con la paleta abierta, la misma tecla la cierra.
    commands: { group: 'app', label: 'Buscar una acción, un flujo o un ajuste', keys: ['mod+K'], when: 'unhandled' },
    newFlow: { group: 'app', label: 'Nuevo flujo', keys: ['mod+N'] },
    settings: { group: 'app', label: 'Abrir Ajustes', keys: ['mod+,'] },
    shortcuts: { group: 'app', label: 'Ver los atajos de teclado', keys: ['F1'] },
    sidebar: { group: 'app', label: 'Mostrar u ocultar el panel de la izquierda', keys: ['mod+B'] },

    nextTab: { group: 'tabs', label: 'Pestaña siguiente', keys: ['ctrl+Tab'], when: 'always' },
    previousTab: { group: 'tabs', label: 'Pestaña anterior', keys: ['ctrl+shift+Tab'], when: 'always' },
    goToTab: {
        group: 'tabs',
        label: 'Ir a una pestaña por su posición; con el 9, a la última',
        keys: [1, 2, 3, 4, 5, 6, 7, 8, 9].map((n) => `mod+${n}`),
        show: 'mod+1–9',
    },
    closeTab: { group: 'tabs', label: 'Cerrar la pestaña', keys: ['mod+W'] },
    reopenTab: { group: 'tabs', label: 'Reabrir la última cerrada', keys: ['mod+shift+T'] },

    save: { group: 'flow', label: 'Guardar', keys: ['mod+S'] },
    execute: { group: 'flow', label: 'Ejecutar el flujo', keys: ['mod+Enter'] },
    undo: { group: 'flow', label: 'Deshacer', keys: ['mod+Z'], when: 'notTyping' },
    redo: { group: 'flow', label: 'Rehacer', keys: ['mod+shift+Z', 'ctrl+Y'], when: 'notTyping' },
    // Dentro del visor de resultados es el suyo.
    search: { group: 'flow', label: 'Buscar en el flujo', keys: ['mod+F'], when: 'unhandled' },
    assistant: { group: 'flow', label: 'Abrir o cerrar el asistente de IA', keys: ['mod+I'] },
    runs: { group: 'flow', label: 'Mostrar u ocultar ejecuciones y consola', keys: ['mod+J'] },
    closePanel: { group: 'flow', label: 'Cerrar el panel del nodo', keys: ['Escape'], when: 'unhandled' },

    duplicate: { group: 'canvas', label: 'Duplicar el nodo elegido', keys: ['mod+D'] },
    remove: { group: 'canvas', label: 'Eliminar lo elegido', keys: ['Delete', 'Backspace'] },
    selectAll: { group: 'canvas', label: 'Elegir todo', keys: ['mod+A'], when: 'notTyping' },
    selectArea: { group: 'canvas', label: 'Elegir varios nodos', keys: ['shift+arrastrar'] },
    selectMore: { group: 'canvas', label: 'Añadir un nodo a lo elegido', keys: ['mod+clic'] },
    move: { group: 'canvas', label: 'Mover lo elegido', keys: ['flechas'] },
    fit: { group: 'canvas', label: 'Ver todo el flujo', keys: ['1'], when: 'notTyping' },
    actualSize: { group: 'canvas', label: 'Volver al 100 %', keys: ['0'], when: 'notTyping' },
    zoomIn: { group: 'canvas', label: 'Acercar', keys: ['[plus]', 'shift+[plus]', '='], when: 'notTyping' },
    zoomOut: { group: 'canvas', label: 'Alejar', keys: ['-'], when: 'notTyping' },

    // Los escucha cada campo: aquí solo se cuentan.
    insertData: { group: 'writing', label: 'Insertar un dato de otro nodo', keys: ['{{'] },
    findInResult: { group: 'writing', label: 'Buscar dentro de un resultado o un código', keys: ['mod+F'] },
    mention: { group: 'writing', label: 'Mencionar un nodo en el asistente', keys: ['@'] },
    send: { group: 'writing', label: 'Enviar el mensaje al asistente', keys: ['Enter'] },
    newLine: { group: 'writing', label: 'Salto de línea en el mensaje', keys: ['shift+Enter'] },
    testWide: { group: 'writing', label: 'Probar el nodo desde la ventana ampliada', keys: ['mod+Enter'] },
    sendWide: { group: 'writing', label: 'Enviar el mensaje desde la ventana ampliada', keys: ['mod+Enter'] },
    assistantMode: { group: 'writing', label: 'Cambiar los permisos del asistente', keys: ['shift+Tab'] },
    leaveField: { group: 'writing', label: 'Salir del campo', keys: ['Escape'] },
} satisfies Record<string, Shortcut>;

export type ShortcutId = keyof typeof SHORTCUTS;

const shortcutOf = (id: ShortcutId): Shortcut => SHORTCUTS[id];

/** Cómo se escribe cada tecla: en un Mac y en lo demás. */
const NAMES: Record<string, [mac: string, other: string]> = {
    ctrl: ['⌃', 'Ctrl'],
    shift: ['⇧', 'Mayús'],
    mod: ['⌘', 'Ctrl'],
    Enter: ['↵', '↵'],
    Tab: ['⇥', 'Tab'],
    Escape: ['esc', 'Esc'],
    Delete: ['⌫', 'Supr'],
    '[plus]': ['+', '+'],
};
/** En un Mac los modificadores tienen un orden fijo, y van antes que la tecla. */
const MAC_ORDER = ['ctrl', 'shift', 'mod'];

/** Las teclas de un atajo, como están escritas en este teclado. */
export function shortcutKeys(id: ShortcutId): string[] {
    const { keys, show = keys[0] } = shortcutOf(id);
    const parts = show.split('+');
    const place = (key: string) => (MAC_ORDER.includes(key) ? MAC_ORDER.indexOf(key) : MAC_ORDER.length);
    if (isMac()) parts.sort((a, b) => place(a) - place(b));
    return parts.map((key) => NAMES[key]?.[isMac() ? 0 : 1] ?? key[0].toUpperCase() + key.slice(1));
}

/** Lo mismo en una sola palabra: ⌘S o Ctrl+S. */
export const shortcutText = (id: ShortcutId) => shortcutKeys(id).join(isMac() ? '' : '+');

/** Algo abierto por encima, con sus propias teclas. */
const OVERLAY = '[role=dialog],[role=alertdialog],[role=menu],[role=listbox]';

type Action = (event: KeyboardEvent) => void;

/** Los que alguien escucha ahora: lo que se puede hacer desde la pantalla abierta. */
const connected = new Map<ShortcutId, Action>();

/** Lo que hace ese atajo aquí y ahora, para ofrecerlo sin la tecla; nada si en esta pantalla no vale. */
export function connectedShortcut(id: ShortcutId): (() => void) | undefined {
    const action = connected.get(id);
    return action && (() => action(new KeyboardEvent('keydown')));
}

/** Escucha esos atajos mientras el componente está montado. */
export function useShortcuts(actions: Partial<Record<ShortcutId, Action>>) {
    const mod = isMac() ? 'meta' : 'ctrl';

    useEffect(() => {
        const mine = Object.entries(actions) as [ShortcutId, Action][];
        mine.forEach(([id, action]) => connected.set(id, action));
        return () => mine.forEach(([id, action]) => connected.get(id) === action && connected.delete(id));
    });

    useHotkeys(
        (Object.keys(actions) as ShortcutId[]).flatMap((id) => {
            const { keys, when } = shortcutOf(id);
            const run = (event: KeyboardEvent) => {
                if (when && event.defaultPrevented) return;
                if (when === 'notTyping' && isTyping(event.target)) return;
                if (when !== 'always' && document.querySelector(OVERLAY)) return;
                event.preventDefault();
                actions[id]!(event);
            };
            // El `mod` de `useHotkeys` acepta las dos, y en un Mac Ctrl+F o Ctrl+D ya mueven el cursor.
            return keys.map((key): [string, typeof run, { preventDefault: boolean }] => [
                key.replace('mod', mod),
                run,
                { preventDefault: false },
            ]);
        }),
        // Al escribir decide `when`.
        [],
        true
    );
}
