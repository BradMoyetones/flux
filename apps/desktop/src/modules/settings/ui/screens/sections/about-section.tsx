import { useState } from 'react';
import type { Update } from '@tauri-apps/plugin-updater';
import { BookOpen, Bug, Code2, FileText, RefreshCw } from 'lucide-react';
import { toast } from 'sonner';
import { Button } from '@flux/ui/button';
import { Logo } from '@/components/logo';
import { APP_CONFIG } from '@/config/app';
import { useReleaseNotesStore } from '@/shared/contexts/release-notes-store';
import { tabActions } from '@/shared/state/tabs';
import { useUpdater } from '@/ui/hooks/use-updater';
import { SectionCard } from '../../components/controls';

const LINKS = [
    { label: 'Documentación', icon: BookOpen, href: APP_CONFIG.getDocumentationUrl() },
    { label: 'Repositorio', icon: Code2, href: APP_CONFIG.getRepoUrl() },
    { label: 'Avisar de un fallo', icon: Bug, href: APP_CONFIG.getReportBugUrl() },
];

/** Las de esta versión, aunque antes se hayan visto las de una actualización. */
function openInstalledNotes() {
    useReleaseNotesStore.getState().setPendingNotes(null);
    tabActions.open('/release-notes');
}

export function AboutSection() {
    const { appVersion, checkForUpdates, promptUpdate } = useUpdater();
    const [checking, setChecking] = useState(false);
    const [update, setUpdate] = useState<Update | null>(null);

    const check = async () => {
        if (update) return promptUpdate(update);
        setChecking(true);
        const found = await checkForUpdates();
        setChecking(false);
        setUpdate(found);
        if (!found) toast.success('Ya tienes la última versión');
    };

    return (
        <>
            <SectionCard>
                <div className="flex items-center gap-3">
                    <Logo className="size-10" />
                    <div className="flex-1">
                        <p className="font-medium">Flux</p>
                        <p className="text-xs text-muted-foreground">Versión {appVersion}, licencia GPL-3.0</p>
                    </div>
                    <Button variant="outline" size="sm" onClick={check} disabled={checking}>
                        <RefreshCw className={checking ? 'animate-spin' : undefined} />
                        {checking ? 'Buscando…' : update ? `Instalar la ${update.version}` : 'Buscar actualizaciones'}
                    </Button>
                </div>
            </SectionCard>
            <div className="flex flex-wrap gap-2 px-1">
                {LINKS.map(({ label, icon: Icon, href }) => (
                    <Button key={label} variant="outline" size="sm" asChild>
                        <a target="_blank" rel="noopener noreferrer" href={href}>
                            <Icon />
                            {label}
                        </a>
                    </Button>
                ))}
                <Button variant="outline" size="sm" onClick={openInstalledNotes}>
                    <FileText />
                    Novedades
                </Button>
            </div>
        </>
    );
}
