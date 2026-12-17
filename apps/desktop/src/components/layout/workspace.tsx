import { useEffect } from 'react';
import { api } from '@flux/api';
import { resolveRoute } from '@/shared/router/route-meta';
import { tabViews } from '@/shared/router/tab-views';
import { TabProvider } from '@/shared/state/tab-context';
import { useTabs } from '@/shared/state/tabs';
import { isMac } from '@/shared/utils/platform';
import { ErrorBoundary } from './ErrorBoundary';
import { useTabTitle } from './top-bar';

/**
 * La pestaña visible. Las demás no se dibujan: lo que hay que conservar de ellas (el flujo,
 * sus cambios y sus paneles) está en stores por pestaña, no en los componentes.
 */
export function Workspace() {
    const { activeTab } = useTabs();
    const title = `Flux - ${useTabTitle(activeTab)}`;

    useEffect(() => {
        document.title = title;
        if (!isMac()) api.window.getCurrentWindow().setTitle(title).catch(console.error);
    }, [title]);

    const route = resolveRoute(activeTab.path);
    const View = route && tabViews[route.meta.pattern];
    if (!View) return null;
    return (
        <TabProvider key={activeTab.id} tab={activeTab}>
            <ErrorBoundary>
                <View />
            </ErrorBoundary>
        </TabProvider>
    );
}
