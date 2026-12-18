import { useState, type ComponentType } from 'react';
import { getDefaultStore } from 'jotai';
import { Search } from 'lucide-react';
import { cn } from 'cn';
import { InputGroup, InputGroupAddon, InputGroupInput } from '@flux/ui/input-group';
import { tabScopedAtom } from '@/shared/state/tab-scoped';
import { tabActions } from '@/shared/state/tabs';
import { plain } from '@/shared/utils/plain';
import { SECTIONS, type SectionId } from '../../lib/data';
import { AboutSection } from './sections/about-section';
import { AiSection } from './sections/ai-section';
import { GeneralSection } from './sections/general-section';
import { NotificationsSection } from './sections/notifications-section';
import { SystemSection } from './sections/system-section';
import { VariablesSection } from './sections/variables-section';
import { WhatsAppSection } from './sections/whatsapp-section';

const CONTENT: Record<SectionId, ComponentType> = {
    general: GeneralSection,
    whatsapp: WhatsAppSection,
    variables: VariablesSection,
    ai: AiSection,
    notifications: NotificationsSection,
    system: SystemSection,
    about: AboutSection,
};

const sectionScope = tabScopedAtom<SectionId>('general');

/** Abre Ajustes (o vuelve a su pestaña) en esa sección. */
export function openSettings(section: SectionId) {
    const tabId = tabActions.open('/settings');
    if (tabId) getDefaultStore().set(sectionScope.family(tabId), section);
}

export default function SettingsView() {
    const [active, setActive] = sectionScope.useTabAtom();
    const [query, setQuery] = useState('');
    const Content = CONTENT[active];

    const text = plain(query.trim());
    const found = SECTIONS.filter((s) => plain(`${s.label} ${s.keywords}`).includes(text));

    return (
        <div className="flex h-full">
            <aside className="w-55 shrink-0 border-r p-2">
                <InputGroup className="mb-2 bg-background/60">
                    <InputGroupAddon>
                        <Search className="size-3.5" />
                    </InputGroupAddon>
                    <InputGroupInput
                        value={query}
                        onChange={(e) => setQuery(e.target.value)}
                        placeholder="Buscar ajustes"
                        aria-label="Buscar ajustes"
                    />
                </InputGroup>
                <nav aria-label="Ajustes">
                    {found.map(({ id, label, icon: Icon }) => (
                        <button
                            key={id}
                            type="button"
                            aria-current={active === id}
                            onClick={() => setActive(id)}
                            className={cn(
                                'flex h-7 w-full items-center gap-2 rounded-md px-2 text-left outline-none focus-visible:ring-2 focus-visible:ring-ring/50',
                                active === id
                                    ? 'bg-accent font-medium text-accent-foreground'
                                    : 'text-foreground/80 hover:bg-foreground/5'
                            )}
                        >
                            <Icon className="size-4" />
                            {label}
                        </button>
                    ))}
                </nav>
                {!found.length && <p className="py-4 text-center text-xs text-muted-foreground">Sin resultados</p>}
            </aside>
            <div className="min-w-0 flex-1 overflow-y-auto bg-background">
                <div key={active} className="mx-auto flex max-w-2xl flex-col gap-5 p-5">
                    <h1 className="px-1 text-base font-semibold">{SECTIONS.find((s) => s.id === active)!.label}</h1>
                    <Content />
                </div>
            </div>
        </div>
    );
}
