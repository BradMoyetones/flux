import { AlertTriangle, Ellipsis, Folder, FolderOpen, FolderPlus, Layers, Plus, Trash2 } from 'lucide-react';
import { toast } from 'sonner';
import { api, type Workspace } from '@flux/api';
import { Button } from '@flux/ui/button';
import { ScrollArea } from '@flux/ui/scroll-area';
import { ActionsContextMenu, ActionsMenu, type Action } from '@/components/actions';
import { confirmAction } from '@/components/confirm-dialog';
import { SidebarGroup, sidebarRow } from '@/components/layout/sidebar';
import { errorMessage } from '@/shared/utils/error-message';
import { useHomeStore, workspaceName } from '../../stores/home-store';

const MAIN = 'flex min-w-0 flex-1 items-center gap-2 self-stretch text-left outline-none focus-visible:underline';

const Count = ({ value }: { value: number }) => (
    <span className="text-[11px] text-muted-foreground tabular-nums">{value}</span>
);

export async function removeWorkspace({ path }: Workspace) {
    const ok = await confirmAction({
        title: `Quitar «${workspaceName(path)}»`,
        message: 'Los flujos siguen en su carpeta. Solo dejan de aparecer en Flux.',
        action: 'Quitar',
    });
    if (ok) await useHomeStore.getState().removeWorkspace(path);
}

const workspaceActions = (workspace: Workspace): Action[] => [
    {
        label: 'Nuevo flujo aquí',
        icon: Plus,
        disabled: !!workspace.error,
        run: () => useHomeStore.getState().createFlow(workspace.path),
    },
    {
        label: 'Abrir la carpeta',
        icon: FolderOpen,
        disabled: !!workspace.error,
        run: () => api.workflows.openWorkspace(workspace.path).catch((e) => toast.error(errorMessage(e))),
    },
    '-',
    { label: 'Quitar workspace', icon: Trash2, destructive: true, run: () => removeWorkspace(workspace) },
];

export function WorkspaceSidebar() {
    const { workspaces, workflows, selected, addWorkspace } = useHomeStore();
    const select = (path: string | null) => useHomeStore.setState({ selected: path });

    return (
        <div className="flex h-full flex-col">
            <ScrollArea className="min-h-0 flex-1">
                <nav className="p-2" aria-label="Workspaces">
                    <div className={sidebarRow(selected === null)}>
                        <button
                            type="button"
                            className={MAIN}
                            aria-current={selected === null}
                            onClick={() => select(null)}
                        >
                            <Layers className="size-4 shrink-0" />
                            <span className="flex-1 truncate">Todos los flujos</span>
                        </button>
                        <Count value={workflows.length} />
                    </div>
                    <div className="pt-2">
                        <SidebarGroup title="Workspaces">
                            {workspaces.map((workspace) => (
                                <WorkspaceRow
                                    key={workspace.path}
                                    workspace={workspace}
                                    active={selected === workspace.path}
                                    count={workflows.filter((f) => f.workspace === workspace.path).length}
                                    onSelect={() => select(workspace.path)}
                                />
                            ))}
                        </SidebarGroup>
                    </div>
                </nav>
            </ScrollArea>
            <div className="p-2">
                <Button
                    variant="ghost"
                    size="sm"
                    className="w-full justify-start font-normal text-muted-foreground"
                    onClick={addWorkspace}
                >
                    <FolderPlus />
                    Añadir workspace
                </Button>
            </div>
        </div>
    );
}

function WorkspaceRow({
    workspace,
    active,
    count,
    onSelect,
}: {
    workspace: Workspace;
    active: boolean;
    count: number;
    onSelect: () => void;
}) {
    const name = workspaceName(workspace.path);
    const actions = workspaceActions(workspace);
    const Icon = active ? FolderOpen : Folder;
    return (
        <ActionsContextMenu actions={actions}>
            <div className={sidebarRow(active)} title={workspace.path}>
                <button type="button" className={MAIN} aria-current={active} onClick={onSelect}>
                    <Icon className="size-4 shrink-0" />
                    <span className="flex-1 truncate">{name}</span>
                </button>
                <span className="hidden group-focus-within:block group-hover:block has-aria-expanded:block">
                    <ActionsMenu label={`Acciones de ${name}`} actions={actions} align="start">
                        <Button variant="ghost" size="icon-xs" aria-label={`Acciones de ${name}`}>
                            <Ellipsis />
                        </Button>
                    </ActionsMenu>
                </span>
                <span className="group-focus-within:hidden group-hover:hidden">
                    {workspace.error ? (
                        <AlertTriangle className="size-3.5 text-warning" aria-label="No se puede leer" />
                    ) : (
                        <Count value={count} />
                    )}
                </span>
            </div>
        </ActionsContextMenu>
    );
}
