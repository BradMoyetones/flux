import { useEffect, useRef, useState, type KeyboardEvent, type RefObject } from 'react';
import { Reorder } from 'motion/react';
import { useStore } from 'zustand';
import { ChevronDown, FolderOpen, Plug, Plus, Search, Settings, X } from 'lucide-react';
import { cn } from 'cn';
import { api } from '@flux/api';
import { Button } from '@flux/ui/button';
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from '@flux/ui/dropdown-menu';
import { ActionsContextMenu, type Action } from '@/components/actions';
import { confirmAction } from '@/components/confirm-dialog';
import { Logo } from '@/components/logo';
import { InlineEdit } from '@/components/inline-edit';
import { StatusIcon } from '@/components/status';
import { Tip } from '@/components/tip';
import { openCommands } from '@/modules/app/react/command-palette';
import { useConnections } from '@/modules/connections/connectors';
import { getFlowStore, isFlowTabDirty, useFlowDirty } from '@/modules/flows/core/use-flow-store';
import { useHomeStore } from '@/modules/home/stores/home-store';
import { openSettings } from '@/modules/settings/ui/screens';
import { getTabIcon, resolveRoute } from '@/shared/router/route-meta';
import { HOME_TAB, tabActions, useTabs, type Tab } from '@/shared/state/tabs';
import { shortcutText } from '@/shared/shortcuts';
import { isMac, revealLabel } from '@/shared/utils/platform';
import { WindowControls } from './window-controls';

const TAB =
    'group flex h-7 items-center gap-1.5 rounded-md border text-sm outline-none select-none focus-visible:ring-2 focus-visible:ring-ring/50';
const ACTIVE = 'border-border bg-background shadow-xs';
const INACTIVE = 'border-transparent text-foreground/70 hover:bg-foreground/5 hover:text-foreground';

/** Barra superior, 40 px: pestañas, conexiones, ajustes y botones de la ventana. */
export function TopBar() {
    const { tabs, activeId, activateTab } = useTabs();
    const createFlow = useHomeStore((s) => s.createFlow);
    const connections = useConnections();
    const problem = connections.find((c) => c.accounts.some((a) => a.tone === 'danger'))?.connector;
    const connected = connections.some((c) => c.accounts.some((a) => a.tone === 'success'));
    const rest = tabs.filter((tab) => tab.id !== HOME_TAB.id);
    const row = useRef<HTMLDivElement>(null);
    const overflowing = useOverflow(row, rest.length);

    const onKeyDown = (e: KeyboardEvent) => {
        const step = { ArrowRight: 1, ArrowLeft: -1 }[e.key];
        if (!step) return;
        e.preventDefault();
        tabActions.step(step);
        requestAnimationFrame(() => document.querySelector<HTMLElement>('[role=tab][aria-selected=true]')?.focus());
    };

    return (
        <header
            data-tauri-drag-region
            className={cn('flex h-10 shrink-0 items-center gap-1 border-b pl-2', isMac() && 'pr-1')}
        >
            {/* Aquí dibuja macOS sus tres botones. */}
            {isMac() && <div data-tauri-drag-region className="w-17 shrink-0 self-stretch" />}
            <div role="tablist" aria-label="Pestañas" className="flex min-w-0 items-center gap-1" onKeyDown={onKeyDown}>
                <button
                    type="button"
                    role="tab"
                    aria-selected={activeId === HOME_TAB.id}
                    tabIndex={activeId === HOME_TAB.id ? 0 : -1}
                    onClick={() => activateTab(HOME_TAB.id)}
                    className={cn(TAB, 'shrink-0 px-2', activeId === HOME_TAB.id ? ACTIVE : INACTIVE)}
                >
                    <Logo className="size-4" />
                    Inicio
                </button>
                <Reorder.Group
                    as="div"
                    ref={row}
                    axis="x"
                    values={rest.map((tab) => tab.id)}
                    onReorder={tabActions.reorder}
                    // «Inicio» se queda fijo: solo se desplazan las demás.
                    className="flex min-w-0 items-center gap-1 overflow-x-auto [scrollbar-width:none]"
                    onWheel={(e) => (e.currentTarget.scrollLeft += e.deltaY)}
                >
                    {rest.map((tab) => (
                        <TabItem key={tab.id} tab={tab} active={tab.id === activeId} alone={rest.length < 2} />
                    ))}
                </Reorder.Group>
            </div>
            {overflowing && <TabsMenu tabs={rest} activeId={activeId} />}
            <Tip text="Nuevo flujo" keys={shortcutText('newFlow')}>
                <Button variant="ghost" size="icon-sm" aria-label="Nuevo flujo" onClick={() => createFlow()}>
                    <Plus />
                </Button>
            </Tip>
            <div data-tauri-drag-region className="min-w-4 flex-1 self-stretch" />
            <Tip text="Buscar comandos" keys={shortcutText('commands')}>
                <Button variant="ghost" size="icon-sm" aria-label="Buscar comandos" onClick={openCommands}>
                    <Search />
                </Button>
            </Tip>
            <Tip text={problem ? `${problem.name}: una cuenta necesita atención` : 'Conexiones'}>
                <Button
                    variant="ghost"
                    size="icon-sm"
                    aria-label="Conexiones"
                    className="relative"
                    onClick={() => openSettings('connections', problem?.id)}
                >
                    <Plug />
                    {(problem || connected) && (
                        <span
                            className={cn(
                                'absolute top-0.5 right-0.5 size-2 rounded-full',
                                problem ? 'bg-destructive' : 'bg-success'
                            )}
                        />
                    )}
                </Button>
            </Tip>
            <Tip text="Ajustes" keys={shortcutText('settings')}>
                <Button
                    variant="ghost"
                    size="icon-sm"
                    aria-label="Ajustes"
                    onClick={() => tabActions.open('/settings')}
                >
                    <Settings />
                </Button>
            </Tip>
            <WindowControls />
        </header>
    );
}

/** Si las pestañas no caben. La que está abierta se queda a la vista aunque cambie el sitio. */
function useOverflow(row: RefObject<HTMLDivElement | null>, count: number) {
    const [overflowing, setOverflowing] = useState(false);
    useEffect(() => {
        const element = row.current!;
        const update = () => {
            // Con `scrollWidth` contaría también lo que una pestaña se sale mientras se anima.
            const last = element.lastElementChild as HTMLElement | null;
            const end = last ? last.offsetLeft + last.offsetWidth - element.offsetLeft : 0;
            setOverflowing(end > element.clientWidth + 1);
            element.querySelector('[aria-selected=true]')?.scrollIntoView({ block: 'nearest', inline: 'nearest' });
        };
        const resize = new ResizeObserver(update);
        resize.observe(element);
        update();
        return () => resize.disconnect();
    }, [row, count]);
    return overflowing;
}

/** Todas las pestañas en un menú, para llegar a las que no se ven. */
function TabsMenu({ tabs, activeId }: { tabs: Tab[]; activeId: string }) {
    return (
        <DropdownMenu>
            <Tip text="Todas las pestañas">
                <DropdownMenuTrigger asChild>
                    <Button variant="ghost" size="icon-sm" aria-label="Todas las pestañas">
                        <ChevronDown />
                    </Button>
                </DropdownMenuTrigger>
            </Tip>
            <DropdownMenuContent align="end" className="max-h-96 w-64">
                {tabs.map((tab) => (
                    <TabsMenuItem key={tab.id} tab={tab} active={tab.id === activeId} />
                ))}
            </DropdownMenuContent>
        </DropdownMenu>
    );
}

function TabsMenuItem({ tab, active }: { tab: Tab; active: boolean }) {
    const title = useTabTitle(tab);
    const dirty = useFlowDirty(tab.id);
    const Icon = getTabIcon(tab.path);
    return (
        <DropdownMenuItem
            aria-current={active || undefined}
            className={cn(active && 'bg-accent font-medium')}
            onSelect={() => tabActions.activate(tab.id)}
        >
            <Icon className={cn(active && 'text-primary')} />
            <span className="min-w-0 flex-1 truncate">{title}</span>
            {dirty && <DirtyDot />}
        </DropdownMenuItem>
    );
}

function DirtyDot({ className }: { className?: string }) {
    return (
        <span
            className={cn('size-2 shrink-0 rounded-full bg-warning', className)}
            role="img"
            aria-label="Cambios sin guardar"
        />
    );
}

/** El nombre de un flujo está en su archivo: el de una pestaña sin abrir todavía lo sabe el índice. */
export function useTabTitle(tab: Tab): string {
    const route = resolveRoute(tab.path);
    const path = route?.params.pathId;
    const opened = useStore(getFlowStore(tab.id), (s) => (s.loaded ? s.workflowName : undefined));
    const indexed = useHomeStore((s) => path && s.workflows.find((w) => w.path === path)?.name);
    return opened || indexed || route?.title || tab.path;
}

/** Cierra pestañas y pregunta por cada una que tenga cambios sin guardar. */
export async function closeTabs(ids: string[]) {
    for (const id of ids) {
        if (isFlowTabDirty(id)) {
            tabActions.activate(id);
            const discard = await confirmAction({
                title: 'Cambios sin guardar',
                message: `«${getFlowStore(id).getState().workflowName}» tiene cambios sin guardar. Si lo cierras se perderán.`,
                action: 'Cerrar sin guardar',
            });
            if (!discard) return;
        }
        tabActions.close(id);
    }
}

function TabItem({ tab, active, alone }: { tab: Tab; active: boolean; alone: boolean }) {
    const ref = useRef<HTMLDivElement>(null);
    const title = useTabTitle(tab);
    const dirty = useFlowDirty(tab.id);
    const running = useStore(getFlowStore(tab.id), (s) => s.isExecuting);
    const Icon = getTabIcon(tab.path);
    const file = resolveRoute(tab.path)?.params.pathId;
    const loaded = useStore(getFlowStore(tab.id), (s) => s.loaded);
    const naming = useHomeStore((s) => !!file && s.naming === file) && loaded;

    useEffect(() => {
        if (active) ref.current?.scrollIntoView({ block: 'nearest', inline: 'nearest' });
    }, [active]);

    const others = () =>
        tabActions
            .getTabs()
            .map((t) => t.id)
            .filter((id) => id !== tab.id && id !== HOME_TAB.id);
    const actions: Action[] = [
        { label: 'Cerrar', icon: X, keys: shortcutText('closeTab'), run: () => closeTabs([tab.id]) },
        { label: 'Cerrar las demás', disabled: alone, run: () => closeTabs(others()) },
        { label: 'Reabrir la última cerrada', keys: shortcutText('reopenTab'), run: tabActions.reopen },
    ];
    if (file)
        actions.push('-', {
            label: revealLabel(),
            icon: FolderOpen,
            run: () => api.system.reveal(file).catch(console.error),
        });

    return (
        <Reorder.Item
            as="div"
            ref={ref}
            value={tab.id}
            transition={{ duration: 0.15 }}
            className="max-w-48 min-w-28 shrink"
        >
            <ActionsContextMenu actions={actions}>
                <div
                    className={cn(TAB, 'pr-1 pl-2', active ? ACTIVE : INACTIVE)}
                    onAuxClick={(e) => {
                        if (e.button === 1) closeTabs([tab.id]);
                    }}
                >
                    {naming ? (
                        <InlineEdit
                            editing
                            value={title}
                            label="Nombre del flujo"
                            onChange={(name) => getFlowStore(tab.id).getState().setWorkflowName(name)}
                            onDone={() => useHomeStore.setState({ naming: null })}
                            className="w-32"
                        />
                    ) : (
                        <button
                            type="button"
                            role="tab"
                            aria-selected={active}
                            tabIndex={active ? 0 : -1}
                            title={title}
                            onClick={() => tabActions.activate(tab.id)}
                            onKeyDown={(e) => {
                                if (e.key === 'Delete') closeTabs([tab.id]);
                            }}
                            className="flex min-w-0 flex-1 items-center gap-1.5 self-stretch outline-none"
                        >
                            {running ? (
                                <StatusIcon status="running" />
                            ) : (
                                <Icon className={cn('size-3.5 shrink-0', active && 'text-primary')} />
                            )}
                            <span className="truncate">{title}</span>
                        </button>
                    )}
                    <button
                        type="button"
                        tabIndex={-1}
                        aria-label={`Cerrar ${title}`}
                        onClick={() => closeTabs([tab.id])}
                        className="grid size-5 shrink-0 place-items-center rounded-sm hover:bg-foreground/10"
                    >
                        {dirty && <DirtyDot className="group-hover:hidden" />}
                        <X
                            className={cn(
                                'size-3.5',
                                dirty ? 'hidden group-hover:block' : !active && 'opacity-0 group-hover:opacity-100'
                            )}
                        />
                    </button>
                </div>
            </ActionsContextMenu>
        </Reorder.Item>
    );
}
