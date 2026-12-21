import { useEffect } from 'react';
import { useTheme } from 'next-themes';
import { api, NOTIFICATION_OPEN_EVENT, type NotificationTarget } from '@flux/api';
import { closeTabs, TopBar } from '@/components/layout/top-bar';
import { Workspace } from '@/components/layout/workspace';
import { setupFlowListeners } from '@/modules/flows/core/use-flow-store';
import { openRun } from '@/modules/flows/ui/use-editor';
import { startHome, useHomeStore } from '@/modules/home/stores/home-store';
import { openSettings } from '@/modules/settings/ui/screens';
import { useShortcuts } from '@/shared/shortcuts';
import { HOME_TAB, tabActions } from '@/shared/state/tabs';
import { CommandPalette } from './command-palette';

/** Los atajos que valen en cualquier pantalla. Los del editor están en él. */
function useAppShortcuts() {
    useShortcuts({
        newFlow: () => useHomeStore.getState().createFlow(),
        settings: () => tabActions.open('/settings'),
        shortcuts: () => openSettings('shortcuts'),
        nextTab: () => tabActions.step(1),
        previousTab: () => tabActions.step(-1),
        goToTab: ({ key }) => {
            const tabs = tabActions.getTabs();
            const tab = key === '9' ? tabs.at(-1) : tabs[Number(key) - 1];
            if (tab) tabActions.activate(tab.id);
        },
        closeTab: () => {
            const active = tabActions.getActiveId();
            if (active !== HOME_TAB.id) closeTabs([active]);
        },
        reopenTab: () => tabActions.reopen(),
    });
}

export default function App() {
    const { theme } = useTheme();
    useAppShortcuts();

    useEffect(() => {
        setupFlowListeners();
        startHome();
    }, []);

    useEffect(() => {
        const listening = api.events.listen<NotificationTarget>(NOTIFICATION_OPEN_EVENT, ({ payload }) =>
            payload.kind === 'run' ? openRun(payload) : openSettings('connections', payload.id)
        );
        return () => void listening.then((stop) => stop());
    }, []);

    // El material translúcido lo pinta el sistema: tiene que saber si la app está en claro o en oscuro.
    useEffect(() => {
        const fixed = theme === 'light' || theme === 'dark' ? theme : null;
        api.window.getCurrentWindow().setTheme(fixed).catch(console.error);
    }, [theme]);

    return (
        <div className="flex h-screen cursor-default flex-col text-sm text-foreground select-none">
            <TopBar />
            <main className="min-h-0 flex-1">
                <Workspace />
            </main>
            <CommandPalette />
        </div>
    );
}
