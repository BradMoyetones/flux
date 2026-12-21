import { useState, type ReactNode } from 'react';
import { getDefaultStore } from 'jotai';
import { ChevronRight } from 'lucide-react';
import { cn } from 'cn';
import { ScrollArea } from '@flux/ui/scroll-area';
import { SidebarGroup, SidebarLayout, sidebarRow, SidebarSearch } from '@/components/layout/sidebar';
import { ConnectionsSection } from '@/modules/connections/connections-section';
import { CONNECTORS } from '@/modules/connections/connectors';
import { tabScopedAtom } from '@/shared/state/tab-scoped';
import { tabActions } from '@/shared/state/tabs';
import { plain } from '@/shared/utils/plain';
import { GROUPS, type SectionId } from '../../lib/data';
import { AboutSection } from './sections/about-section';
import { AiSection } from './sections/ai-section';
import { AppearanceSection } from './sections/appearance-section';
import { NotificationsSection } from './sections/notifications-section';
import { ProfileSection } from './sections/profile-section';
import { ShortcutsSection } from './sections/shortcuts-section';
import { SystemSection } from './sections/system-section';
import { VariablesSection } from './sections/variables-section';

/** Qué se está viendo. `connector`: la página de uno, dentro de Conexiones. */
const placeScope = tabScopedAtom<{ section: SectionId; connector?: string }>({ section: 'profile' });

/** Abre Ajustes (o vuelve a su pestaña) en esa sección. */
export function openSettings(section: SectionId, connector?: string) {
    const tabId = tabActions.open('/settings');
    if (tabId) getDefaultStore().set(placeScope.family(tabId), { section, connector });
}

const connectorNames = CONNECTORS.map((c) => `${c.name} ${c.keywords}`).join(' ');

export default function SettingsView() {
    const [{ section, connector }, setPlace] = placeScope.useTabAtom();
    const [query, setQuery] = useState('');
    const open = (next: SectionId) => setPlace({ section: next });

    const content: Record<SectionId, ReactNode> = {
        profile: <ProfileSection />,
        appearance: <AppearanceSection />,
        notifications: <NotificationsSection />,
        connections: (
            <ConnectionsSection open={connector} onOpen={(id) => setPlace({ section: 'connections', connector: id })} />
        ),
        ai: <AiSection />,
        variables: <VariablesSection />,
        shortcuts: <ShortcutsSection />,
        system: <SystemSection />,
        about: <AboutSection />,
    };

    const text = plain(query.trim());
    const groups = GROUPS.map((group) => ({
        ...group,
        sections: group.sections.filter(({ id, label, keywords }) =>
            plain(`${label} ${keywords} ${id === 'connections' ? connectorNames : ''}`).includes(text)
        ),
    })).filter((group) => group.sections.length);

    const title = GROUPS.flatMap((g) => g.sections).find((s) => s.id === section)!.label;
    const detail = CONNECTORS.find((c) => c.id === connector)?.name;

    return (
        <SidebarLayout
            what="las secciones"
            bar={
                <h1 className="flex min-w-0 items-center gap-1 px-1 font-medium">
                    {detail ? (
                        <>
                            <button
                                type="button"
                                onClick={() => open(section)}
                                className="rounded-sm text-muted-foreground outline-none hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring/50"
                            >
                                {title}
                            </button>
                            <ChevronRight className="size-3.5 text-muted-foreground" aria-hidden />
                            <span className="truncate">{detail}</span>
                        </>
                    ) : (
                        title
                    )}
                </h1>
            }
            sidebar={
                <div className="flex h-full flex-col">
                    <SidebarSearch value={query} placeholder="Buscar ajustes" onChange={setQuery} />
                    <ScrollArea className="min-h-0 flex-1">
                        <nav aria-label="Ajustes" className="px-2 pb-2">
                            {groups.map((group) => (
                                <SidebarGroup key={group.title} title={group.title}>
                                    {group.sections.map(({ id, label, icon: Icon }) => (
                                        <button
                                            key={id}
                                            type="button"
                                            aria-current={section === id}
                                            onClick={() => open(id)}
                                            className={sidebarRow(section === id)}
                                        >
                                            <Icon className="size-4 shrink-0" />
                                            <span className="truncate">{label}</span>
                                        </button>
                                    ))}
                                </SidebarGroup>
                            ))}
                            {!groups.length && (
                                <p className="py-4 text-center text-xs text-muted-foreground">Sin resultados</p>
                            )}
                        </nav>
                    </ScrollArea>
                </div>
            }
        >
            <ScrollArea key={`${section}/${connector ?? ''}`} className="h-full">
                <div
                    className={cn(
                        'mx-auto flex flex-col gap-5 p-5',
                        section === 'connections' && !detail ? 'max-w-5xl' : 'max-w-2xl'
                    )}
                >
                    {content[section]}
                </div>
            </ScrollArea>
        </SidebarLayout>
    );
}
