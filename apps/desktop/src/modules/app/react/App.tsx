import { useEffect, useState } from 'react';
import { useTheme } from 'next-themes';
import { api, NOTIFICATION_OPEN_EVENT, type NotificationTarget } from '@flux/api';
import { closeTabs, TopBar } from '@/components/layout/top-bar';
import { Workspace } from '@/components/layout/workspace';
import { setupFlowListeners } from '@/modules/flows/core/use-flow-store';
import { openRun } from '@/modules/flows/ui/use-editor';
import { startHome, useHomeStore } from '@/modules/home/stores/home-store';
import { openSettings } from '@/modules/settings/ui/screens';
import { AccountsDialog } from '@/modules/whatsapp/accounts-dialog';
import { HOME_TAB, tabActions } from '@/shared/state/tabs';
import { isMac } from '@/shared/utils/platform';

/** Atajos que valen en cualquier pantalla. Los del editor están en él. */
function onKeyDown(e: KeyboardEvent) {
    if (e.key === 'Tab' && e.ctrlKey) {
        e.preventDefault();
        return tabActions.step(e.shiftKey ? -1 : 1);
    }
    if (!(isMac() ? e.metaKey : e.ctrlKey) || e.altKey || document.querySelector('[role=dialog],[role=alertdialog]'))
        return;
    const active = tabActions.getActiveId();
    const shortcuts: Record<string, () => void> = e.shiftKey
        ? { t: tabActions.reopen }
        : {
              ',': () => tabActions.open('/settings'),
              n: () => useHomeStore.getState().createFlow(),
              w: () => active !== HOME_TAB.id && closeTabs([active]),
          };
    const run = shortcuts[e.key.toLowerCase()];
    if (!run) return;
    e.preventDefault();
    run();
}

export default function App() {
    const { theme } = useTheme();
    const [accountsOpen, setAccountsOpen] = useState(false);

    useEffect(() => {
        setupFlowListeners();
        startHome();
        window.addEventListener('keydown', onKeyDown);
        return () => window.removeEventListener('keydown', onKeyDown);
    }, []);

    useEffect(() => {
        const listening = api.events.listen<NotificationTarget>(NOTIFICATION_OPEN_EVENT, ({ payload }) =>
            payload.kind === 'run' ? openRun(payload) : openSettings('whatsapp')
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
            <TopBar onAccounts={() => setAccountsOpen(true)} />
            <main className="min-h-0 flex-1">
                <Workspace />
            </main>
            <AccountsDialog open={accountsOpen} onOpenChange={setAccountsOpen} />
        </div>
    );
}
