import { useRef, useState, type ReactNode } from 'react';
import { useTheme } from 'next-themes';
import {
    ChevronLeft,
    ChevronRight,
    CopyPlus,
    FolderPlus,
    Keyboard,
    Maximize,
    PanelBottom,
    PanelLeft,
    Play,
    Plus,
    Redo2,
    RotateCcw,
    Save,
    Scan,
    Search,
    Settings,
    Sparkles,
    SquareDashedMousePointer,
    Undo2,
    Workflow,
    X,
    ZoomIn,
    ZoomOut,
    type LucideIcon,
} from 'lucide-react';
import { create } from 'zustand';
import { Command, CommandEmpty, CommandGroup, CommandInput, CommandItem, CommandList } from '@flux/ui/command';
import { Dialog, DialogContent, DialogDescription, DialogTitle } from '@flux/ui/dialog';
import { Kbd, KbdGroup } from '@flux/ui/kbd';
import { CONNECTORS } from '@/modules/connections/connectors';
import { useFlowStore } from '@/modules/flows/core/use-flow-store';
import { nodeIcon, useNodeSpecs } from '@/modules/flows/plugins/specs';
import { useEditor } from '@/modules/flows/ui/use-editor';
import { useFlowMenu } from '@/modules/flows/ui/use-flow-menu';
import { useHomeStore, workspaceName } from '@/modules/home/stores/home-store';
import { openFlow } from '@/modules/home/ui/flow-actions';
import { GROUPS } from '@/modules/settings/lib/data';
import { openSettings } from '@/modules/settings/ui/screens';
import { THEMES } from '@/modules/settings/ui/screens/sections/appearance-section';
import { resolveRoute } from '@/shared/router/route-meta';
import { connectedShortcut, shortcutKeys, SHORTCUTS, useShortcuts, type ShortcutId } from '@/shared/shortcuts';
import { TabProvider } from '@/shared/state/tab-context';
import { useTabs } from '@/shared/state/tabs';
import { matches } from '@/shared/utils/search';

/** Los que no se pueden elegir de una lista: dependen de la tecla, del ratón o del campo en que se está. */
type NotHere =
    | 'commands'
    | 'goToTab'
    | 'closePanel'
    | 'remove'
    | 'selectArea'
    | 'selectMore'
    | 'move'
    | { [K in ShortcutId]: (typeof SHORTCUTS)[K]['group'] extends 'writing' ? K : never }[ShortcutId];

/** En este orden salen. Un atajo nuevo pide aquí su icono. */
const ACTIONS: Record<Exclude<ShortcutId, NotHere>, LucideIcon> = {
    execute: Play,
    save: Save,
    newFlow: Plus,
    assistant: Sparkles,
    search: Search,
    undo: Undo2,
    redo: Redo2,
    duplicate: CopyPlus,
    selectAll: SquareDashedMousePointer,
    runs: PanelBottom,
    sidebar: PanelLeft,
    fit: Maximize,
    actualSize: Scan,
    zoomIn: ZoomIn,
    zoomOut: ZoomOut,
    nextTab: ChevronRight,
    previousTab: ChevronLeft,
    closeTab: X,
    reopenTab: RotateCcw,
    settings: Settings,
    shortcuts: Keyboard,
};

/** Sin buscar nada, solo los últimos flujos: los demás salen al escribir. */
const RECENT = 5;

const usePalette = create(() => ({ open: false }));

export const openCommands = () => usePalette.setState({ open: true });

/** Todo lo que se puede hacer desde donde se está, buscándolo por su nombre. */
export function CommandPalette() {
    const open = usePalette((s) => s.open);
    const chosen = useRef<() => void>(undefined);
    const from = useRef<Element>(null);
    useShortcuts({ commands: openCommands });

    const close = () => usePalette.setState({ open: false });
    const choose = (action: () => void) => {
        chosen.current = action;
        close();
    };

    return (
        <Dialog open={open} onOpenChange={(next) => usePalette.setState({ open: next })}>
            <DialogContent
                showCloseButton={false}
                className="mt-[12vh] self-start overflow-hidden p-0 sm:max-w-xl"
                onKeyDown={(e) => {
                    if (!(e.ctrlKey || e.metaKey) || e.key.toLowerCase() !== 'k') return;
                    e.preventDefault();
                    close();
                }}
                onOpenAutoFocus={() => (from.current = document.activeElement)}
                // El foco vuelve a donde estaba; la acción corre después, por si se lo lleva a otro sitio.
                onCloseAutoFocus={() => {
                    (from.current as HTMLElement | null)?.focus?.();
                    const action = chosen.current;
                    chosen.current = undefined;
                    action?.();
                }}
            >
                <DialogTitle className="sr-only">Comandos</DialogTitle>
                <DialogDescription className="sr-only">
                    Busca una acción, un flujo, un nodo o un ajuste.
                </DialogDescription>
                <Commands choose={choose} />
            </DialogContent>
        </Dialog>
    );
}

type Choose = (action: () => void) => void;

function Commands({ choose }: { choose: Choose }) {
    const [query, setQuery] = useState('');
    const { activeTab } = useTabs();
    const inFlow = !!resolveRoute(activeTab.path)?.params.pathId;
    const workflows = useHomeStore((s) => s.workflows);
    const { setTheme } = useTheme();
    const flows = [...workflows].sort((a, b) => (b.lastRun ?? '').localeCompare(a.lastRun ?? ''));

    return (
        <Command filter={matches} vimBindings={false}>
            <CommandInput
                placeholder="Busca una acción, un flujo, un nodo o un ajuste"
                aria-label="Buscar comandos"
                value={query}
                onValueChange={setQuery}
            />
            <CommandList className="max-h-[min(24rem,60vh)]">
                <CommandEmpty className="text-xs text-muted-foreground">Nada coincide con «{query}».</CommandEmpty>
                <CommandGroup heading="Flujos">
                    {flows.slice(0, query.trim() ? undefined : RECENT).map((flow) => (
                        <Row
                            key={flow.path}
                            id={flow.path}
                            icon={<Workflow />}
                            label={flow.name}
                            keywords={['abrir flujo', workspaceName(flow.workspace)]}
                            detail={workspaceName(flow.workspace)}
                            onSelect={() => choose(() => openFlow(flow.path))}
                        />
                    ))}
                </CommandGroup>
                <CommandGroup heading="Acciones">
                    {(Object.keys(ACTIONS) as (keyof typeof ACTIONS)[]).map((id) => {
                        const run = connectedShortcut(id);
                        const Icon = ACTIONS[id];
                        return (
                            run && (
                                <Row
                                    key={id}
                                    id={id}
                                    icon={<Icon />}
                                    label={SHORTCUTS[id].label}
                                    keys={shortcutKeys(id)}
                                    onSelect={() => choose(run)}
                                />
                            )
                        );
                    })}
                    <Row
                        id="add-workspace"
                        icon={<FolderPlus />}
                        label="Añadir una carpeta de flujos"
                        keywords={['workspace']}
                        onSelect={() => choose(() => useHomeStore.getState().addWorkspace())}
                    />
                </CommandGroup>
                {inFlow && (
                    <TabProvider tab={activeTab}>
                        <OpenFlow choose={choose} />
                    </TabProvider>
                )}
                <CommandGroup heading="Ajustes">
                    {GROUPS.flatMap((group) => group.sections).map(({ id, label, keywords, icon: Icon }) => (
                        <Row
                            key={id}
                            id={`settings:${id}`}
                            icon={<Icon />}
                            label={label}
                            keywords={['ajustes', keywords]}
                            onSelect={() => choose(() => openSettings(id))}
                        />
                    ))}
                    {CONNECTORS.map(({ id, name, keywords, logo: { Icon, color } }) => (
                        <Row
                            key={id}
                            id={`connector:${id}`}
                            icon={<Icon style={{ color }} />}
                            label={`Conexión con ${name}`}
                            keywords={['ajustes conexiones cuentas', keywords]}
                            onSelect={() => choose(() => openSettings('connections', id))}
                        />
                    ))}
                    {THEMES.map(({ value, label, icon: Icon }) => (
                        <Row
                            key={value}
                            id={`theme:${value}`}
                            icon={<Icon />}
                            label={`Tema: ${label.toLowerCase()}`}
                            keywords={['ajustes apariencia modo']}
                            onSelect={() => choose(() => setTheme(value))}
                        />
                    ))}
                </CommandGroup>
            </CommandList>
        </Command>
    );
}

/** Lo que se puede hacer con el flujo abierto, y los nodos que se le pueden añadir. */
function OpenFlow({ choose }: { choose: Choose }) {
    const loaded = useFlowStore((s) => s.loaded);
    const specs = useNodeSpecs();
    const { add } = useEditor();
    const menu = useFlowMenu();
    if (!loaded) return null;
    return (
        <>
            <CommandGroup heading="Este flujo">
                {menu.map(
                    (action) =>
                        action !== '-' &&
                        !action.disabled && (
                            <Row
                                key={action.label}
                                id={`flow:${action.label}`}
                                icon={action.icon && <action.icon />}
                                label={action.label}
                                keywords={['flujo abierto']}
                                onSelect={() => choose(action.run)}
                            />
                        )
                )}
            </CommandGroup>
            <CommandGroup heading="Añadir un nodo">
                {specs.map((spec) => {
                    const Icon = nodeIcon(spec.icon);
                    return (
                        <Row
                            key={spec.type}
                            id={`node:${spec.type}`}
                            icon={<Icon style={{ color: spec.color }} />}
                            label={spec.label}
                            keywords={['añadir nodo', spec.description, spec.category.label]}
                            detail={spec.category.label}
                            onSelect={() => choose(() => add(spec))}
                        />
                    );
                })}
            </CommandGroup>
        </>
    );
}

function Row({
    id,
    icon,
    label,
    keywords = [],
    detail,
    keys,
    onSelect,
}: {
    id: string;
    icon: ReactNode;
    label: string;
    /** Otras palabras con las que se puede buscar. */
    keywords?: string[];
    detail?: string;
    keys?: string[];
    onSelect: () => void;
}) {
    return (
        <CommandItem value={id} keywords={[label, ...keywords]} onSelect={onSelect}>
            {icon}
            <span className="min-w-0 flex-1 truncate">{label}</span>
            {detail && <span className="max-w-40 truncate text-xs text-muted-foreground">{detail}</span>}
            {keys && (
                <KbdGroup data-slot="command-shortcut">
                    {keys.map((key) => (
                        <Kbd key={key}>{key}</Kbd>
                    ))}
                </KbdGroup>
            )}
        </CommandItem>
    );
}
