import { act, createElement } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, describe, expect, it, vi } from 'vitest';

const platform = vi.hoisted(() => vi.fn(() => 'windows'));
vi.mock('@flux/api', () => ({ api: { system: { platform } } }));

import { connectedShortcut, SHORTCUTS, shortcutText, useShortcuts } from './shortcuts';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

let root: Root | undefined;

function listen(actions: Parameters<typeof useShortcuts>[0]) {
    const Listener = () => {
        useShortcuts(actions);
        return null;
    };
    root = createRoot(document.createElement('div'));
    act(() => root!.render(createElement(Listener)));
}

const press = (key: string, init: KeyboardEventInit = {}, target: Element = document.body) =>
    target.dispatchEvent(new KeyboardEvent('keydown', { key, bubbles: true, cancelable: true, ...init }));

afterEach(() => {
    act(() => root?.unmount());
    root = undefined;
    platform.mockReturnValue('windows');
    document.body.innerHTML = '';
});

describe('atajos', () => {
    it('ninguna combinación hace dos cosas', () => {
        // Los de escribir los escucha cada campo.
        const keys = Object.values(SHORTCUTS).flatMap((s) => (s.group === 'writing' ? [] : s.keys));
        expect(keys.filter((key, i) => keys.indexOf(key) !== i)).toEqual([]);
    });

    it('se escriben como en cada sistema', () => {
        const texts = () => (['save', 'reopenTab', 'nextTab', 'remove'] as const).map(shortcutText);
        expect(texts()).toEqual(['Ctrl+S', 'Ctrl+Mayús+T', 'Ctrl+Tab', 'Supr']);
        expect([shortcutText('zoomIn'), shortcutText('goToTab')]).toEqual(['+', 'Ctrl+1–9']);
        platform.mockReturnValue('macos');
        expect(texts()).toEqual(['⌘S', '⇧⌘T', '⌃⇥', '⌫']);
    });

    it('al escribir, deshacer es del campo y guardar es de Flux', () => {
        const [undo, save] = [vi.fn(), vi.fn()];
        listen({ undo, save });
        const input = document.body.appendChild(document.createElement('input'));
        press('z', { ctrlKey: true }, input);
        press('s', { ctrlKey: true }, input);
        expect([undo, save].map((f) => f.mock.calls.length)).toEqual([0, 1]);
        press('z', { ctrlKey: true });
        expect(undo).toHaveBeenCalledOnce();
    });

    it('con un diálogo abierto solo valen los de siempre', () => {
        const [save, nextTab] = [vi.fn(), vi.fn()];
        listen({ save, nextTab });
        document.body.innerHTML = '<div role="dialog"></div>';
        press('s', { ctrlKey: true });
        press('Tab', { ctrlKey: true });
        expect([save, nextTab].map((f) => f.mock.calls.length)).toEqual([0, 1]);
    });

    it('en un Mac se usa ⌘, y Ctrl sigue siendo del sistema', () => {
        platform.mockReturnValue('macos');
        const save = vi.fn();
        listen({ save });
        press('s', { ctrlKey: true });
        expect(save).not.toHaveBeenCalled();
        press('s', { metaKey: true });
        expect(save).toHaveBeenCalledOnce();
    });

    it('la paleta ofrece solo los de la pantalla que se ve', () => {
        const save = vi.fn();
        listen({ save });
        connectedShortcut('save')?.();
        expect(save).toHaveBeenCalledOnce();
        expect(connectedShortcut('undo')).toBeUndefined();
        act(() => root!.unmount());
        root = undefined;
        expect(connectedShortcut('save')).toBeUndefined();
    });
});
