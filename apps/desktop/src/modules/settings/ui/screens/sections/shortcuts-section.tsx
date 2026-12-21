import { useState } from 'react';
import { Kbd, KbdGroup } from '@flux/ui/kbd';
import { SidebarSearch } from '@/components/layout/sidebar';
import { SHORTCUT_GROUPS, shortcutKeys, SHORTCUTS, shortcutText, type ShortcutId } from '@/shared/shortcuts';
import { plain } from '@/shared/utils/plain';
import { SectionCard, SettingRow } from '../../components/controls';

const IDS = Object.keys(SHORTCUTS) as ShortcutId[];

/** Todos los atajos, tal como los escucha la aplicación. */
export function ShortcutsSection() {
    const [query, setQuery] = useState('');
    const text = plain(query.trim());
    const found = IDS.filter((id) => plain(`${SHORTCUTS[id].label} ${shortcutText(id)}`).includes(text));
    const groups = Object.entries(SHORTCUT_GROUPS)
        .map(([group, title]) => ({ title, ids: found.filter((id) => SHORTCUTS[id].group === group) }))
        .filter(({ ids }) => ids.length);

    return (
        <>
            {/* El buscador trae el margen de las barras laterales. */}
            <div className="-m-2">
                <SidebarSearch value={query} placeholder="Buscar un atajo o una tecla" onChange={setQuery} />
            </div>
            {groups.map(({ title, ids }) => (
                <SectionCard key={title} title={title} rows>
                    {ids.map((id) => (
                        <SettingRow key={id} title={SHORTCUTS[id].label}>
                            <KbdGroup>
                                {shortcutKeys(id).map((key) => (
                                    <Kbd key={key} className="h-6 min-w-6 border px-1.5">
                                        {key}
                                    </Kbd>
                                ))}
                            </KbdGroup>
                        </SettingRow>
                    ))}
                </SectionCard>
            ))}
            {!groups.length && (
                <p className="py-8 text-center text-xs text-muted-foreground">Ningún atajo coincide con «{query}».</p>
            )}
        </>
    );
}
