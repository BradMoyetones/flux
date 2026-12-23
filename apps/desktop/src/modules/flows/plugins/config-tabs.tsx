import { useEffect, useRef, type ReactNode } from 'react';
import type { KeyValueRow, NodeField } from '@flux/api';
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@flux/ui/tabs';
import { ScrollRow } from '@/components/scroll-row';
import { cn } from 'cn';
import { isUsed } from '../core/rows';
import { LINE_TAB, LINE_TABS, PanelScroll } from '../ui/components/panel';
import { TabBadge } from '../ui/components/tab-badge';
import { FieldRow } from './config-form';
import { activeFields, fieldValue } from './specs';

type Config = Record<string, unknown>;

/** Lo que un nodo añade a una pestaña, además de sus campos. */
export interface TabExtras {
    /** En lugar de lo que se cuenta solo. */
    badge?: number | boolean;
    before?: ReactNode;
    after?: ReactNode;
}

const asRows = (value: unknown) => (Array.isArray(value) ? (value as KeyValueRow[]) : []);

/**
 * El formulario de un nodo cuya descripción se reparte en pestañas (`tab`). Cada una dice lo que tiene
 * puesto. Una pestaña con grupos (`section`) es una lista de ajustes, y cada uno se puede restablecer.
 */
export function ConfigTabs({
    fields,
    config,
    settings,
    problems = {},
    shown = config,
    controls = {},
    extras = {},
    tab,
    onTab,
    onChange,
}: {
    fields: NodeField[];
    config: Config;
    /** Los ajustes comunes a todos los nodos: van al final de la última pestaña. */
    settings: { fields: NodeField[]; config: Config; onChange: (config: Config) => void };
    problems?: Record<string, string>;
    /** Con qué configuración se decide qué campos se ven, si no es la que se guarda. */
    shown?: Config;
    /** Un control propio para un campo; `null` si se dibuja en otra parte. */
    controls?: Record<string, ReactNode>;
    /** Por el título de la pestaña. */
    extras?: Record<string, TabExtras>;
    tab: string | undefined;
    onTab: (tab: string) => void;
    onChange: (patch: Config) => void;
}) {
    const tabs: { title: string; fields: NodeField[] }[] = [];
    const active = new Set(activeFields(fields, shown));
    for (const field of fields) {
        if (field.tab) tabs.push({ title: field.tab, fields: [] });
        if (active.has(field) && field.kind !== 'hidden') tabs.at(-1)?.fields.push(field);
    }
    const current = tabs.find((t) => t.title === tab) ?? tabs[0];
    const last = tabs.at(-1);

    // Un campo que no vale puede estar en otra pestaña.
    const wrong = tabs.find((t) => t.fields.some((field) => problems[field.key]))?.title;
    useEffect(() => {
        if (wrong) onTab(wrong);
    }, [wrong]);

    const isChanged = (all: NodeField[], values: Config) => (field: NodeField) =>
        JSON.stringify(fieldValue(all, field.key, values)) !== JSON.stringify(field.default);
    const common = activeFields(settings.fields, settings.config);

    const badgeOf = ({ title, fields: own }: (typeof tabs)[number]): number | boolean => {
        const given = extras[title]?.badge;
        if (given !== undefined) return given;
        const touched = own.filter(isChanged(fields, config));
        // Lo que solo existe por otro ajuste cuenta con él.
        const changed = touched.filter((f) => !f.when.some((c) => touched.some((other) => other.key === c.key))).length;
        if (own.some((field) => field.section)) {
            return (
                changed +
                (title === last?.title ? common.filter(isChanged(settings.fields, settings.config)).length : 0)
            );
        }
        const table = own.find((field) => field.kind === 'keyValue' && !field.when.length);
        return table ? asRows(fieldValue(fields, table.key, config)).filter(isUsed).length : changed > 0;
    };

    const list = useRef<HTMLDivElement>(null);
    useEffect(() => {
        list.current?.querySelector('[data-state=active]')?.scrollIntoView({ block: 'nearest', inline: 'nearest' });
        // Con el número que le salga, que la ensancha.
    }, [current?.title, current && badgeOf(current)]);

    const rowOf = (
        field: NodeField,
        layout: 'stacked' | 'inline',
        all: NodeField[],
        values: Config,
        set: (patch: Config) => void
    ) =>
        field.key in controls && all === fields ? (
            <div key={field.key} className="contents">
                {controls[field.key]}
            </div>
        ) : (
            <FieldRow
                key={`${field.key}:${field.kind}`}
                field={field}
                value={fieldValue(all, field.key, values)}
                config={values}
                problem={all === fields ? problems[field.key] : undefined}
                layout={layout}
                onReset={
                    layout === 'inline' && isChanged(all, values)(field)
                        ? () => set({ [field.key]: structuredClone(field.default) })
                        : undefined
                }
                onChange={set}
            />
        );

    return (
        <Tabs value={current?.title} onValueChange={onTab} className="min-h-0 flex-1 gap-0">
            <div className="flex h-8 shrink-0 border-b">
                <ScrollRow className="px-2 @min-[560px]/form:px-3">
                    <TabsList ref={list} variant="line" className={LINE_TABS}>
                        {tabs.map((t) => (
                            <TabsTrigger key={t.title} value={t.title} className={cn(LINE_TAB, 'scroll-mx-8')}>
                                {t.title}
                                <TabBadge value={badgeOf(t)} />
                            </TabsTrigger>
                        ))}
                    </TabsList>
                </ScrollRow>
            </div>
            {current && (
                <TabsContent value={current.title} className="min-h-0">
                    <PanelScroll>
                        <div className="flex flex-col gap-3 p-3 @min-[560px]/form:px-4">
                            {extras[current.title]?.before}
                            {current.fields.some((field) => field.section) ? (
                                <div className="max-w-[640px]">
                                    {groupsOf(current.fields).map((group) => (
                                        <Group key={group.title} title={group.title}>
                                            {group.fields.map((f) => rowOf(f, 'inline', fields, config, onChange))}
                                        </Group>
                                    ))}
                                    {current === last &&
                                        groupsOf(common).map((group) => (
                                            <Group key={group.title} title={group.title}>
                                                {group.fields.map((f) =>
                                                    rowOf(f, 'inline', settings.fields, settings.config, (patch) =>
                                                        settings.onChange({ ...settings.config, ...patch })
                                                    )
                                                )}
                                            </Group>
                                        ))}
                                </div>
                            ) : (
                                pairUp(current.fields.filter((field) => controls[field.key] !== null)).map((run) => (
                                    <div
                                        key={run[0].key}
                                        className={cn(
                                            'grid grid-cols-[minmax(0,1fr)] gap-3',
                                            run.length > 1 &&
                                                '@min-[560px]/form:grid-cols-[minmax(0,1fr)_minmax(0,1fr)]'
                                        )}
                                    >
                                        {run.map((f) => rowOf(f, 'stacked', fields, config, onChange))}
                                    </div>
                                ))
                            )}
                            {extras[current.title]?.after}
                        </div>
                    </PanelScroll>
                </TabsContent>
            )}
        </Tabs>
    );
}

function Group({ title, children }: { title: string | null; children: ReactNode }) {
    return (
        <section
            data-section={title}
            className="mt-3 flex flex-col gap-2 border-t pt-3 first:mt-0 first:border-t-0 first:pt-0"
        >
            {title && <h4 className="font-medium">{title}</h4>}
            {children}
        </section>
    );
}

function groupsOf(fields: NodeField[]) {
    const groups: { title: string | null; fields: NodeField[] }[] = [];
    for (const field of fields) {
        if (!groups.length || field.section) groups.push({ title: field.section, fields: [] });
        groups.at(-1)!.fields.push(field);
    }
    return groups;
}

/** Dos campos cortos seguidos (usuario y contraseña, nombre y valor) van juntos si hay sitio. */
function pairUp(fields: NodeField[]) {
    const short = (field: NodeField) => field.kind === 'secret' || (field.kind === 'text' && !field.multiline);
    const runs: NodeField[][] = [];
    for (const field of fields) {
        const run = runs.at(-1);
        if (run?.length === 1 && short(run[0]) && short(field)) run.push(field);
        else runs.push([field]);
    }
    return runs;
}
