import React, { useEffect } from 'react';
import ReactDOM from 'react-dom/client';
import { ThemeProvider } from '@/components/layout/theme-provider';
import { invoke } from '@tauri-apps/api/core';
import { api } from '@flux/api';
import App from './modules/app/react/App';
import { OnboardingView } from './modules/onboarding/onboarding-view';
import { Toaster } from '@flux/ui/sonner';
import { ConfirmDialog } from './components/confirm-dialog';
import { useApprovals } from './ui/hooks/use-approvals';
import { useUpdater } from './ui/hooks/use-updater';
import { TooltipProvider } from '@flux/ui/tooltip';
import { ColorThemeProvider } from './shared/contexts/color-theme-provider';
import { useUserStore } from './shared/stores/user-store';
import { showNotesAfterUpdate } from './modules/release-notes/lib/installed';

import './ui/styles/index.css';
import { ErrorBoundary } from './components/layout/ErrorBoundary';

function UpdaterComponent() {
    const { checkForUpdates, promptUpdate } = useUpdater();

    useEffect(() => {
        // El splash se cierra en cuanto la UI montó: NUNCA depende de la red.
        // (Rust además lo fuerza tras un timeout de seguridad.)
        invoke('close_splashscreen').catch(console.error);

        // La revisión de actualizaciones corre después, sin bloquear el arranque.
        checkForUpdates()
            .then((update) => {
                if (update) promptUpdate(update);
            })
            .catch(console.error);
    }, []);

    return null;
}

function ApprovalsComponent() {
    useApprovals();
    return null;
}

function Root() {
    const isFirstTime = useUserStore((s) => s.isFirstTime);
    return isFirstTime ? <OnboardingView /> : <App />;
}

// El WebView no abre los enlaces externos: los manda al navegador del sistema.
document.addEventListener('click', (event) => {
    const link = (event.target as Element | null)?.closest?.<HTMLAnchorElement>('a[href^="http"]');
    if (!link) return;
    event.preventDefault();
    api.system.openUrl(link.href).catch(console.error);
});

async function initApp() {
    // Rust dice si la ventana tiene material translúcido; el resto es una variable CSS.
    document.documentElement.dataset.effect = window.__FLUX_EFFECT__ ? 'on' : 'off';

    try {
        // Inicializar el store de Zustand desde tauri-plugin-store
        await useUserStore.getState().initStore();
    } catch (error) {
        console.error('Error al inicializar el store:', error);
    }

    showNotesAfterUpdate(useUserStore.getState().isFirstTime).catch(console.error);

    ReactDOM.createRoot(document.getElementById('root') as HTMLElement).render(
        <React.StrictMode>
            <ThemeProvider attribute="class" defaultTheme="system" enableSystem disableTransitionOnChange>
                <ErrorBoundary>
                    <ColorThemeProvider>
                        <TooltipProvider delayDuration={0}>
                            <Root />
                            <Toaster />
                            <ConfirmDialog />

                            {/* Componentes de utilidad en segundo plano */}
                            <UpdaterComponent />
                            <ApprovalsComponent />
                        </TooltipProvider>
                    </ColorThemeProvider>
                </ErrorBoundary>
            </ThemeProvider>
        </React.StrictMode>
    );
}

initApp();
