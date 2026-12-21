import { Clock, Hand, Workflow, Zap } from 'lucide-react';
import { cn } from 'cn';
import type { WorkflowSummary } from '@flux/api';
import { ScrollArea } from '@flux/ui/scroll-area';
import { ActionsContextMenu, ActionsMenu } from '@/components/actions';
import { StatusIcon } from '@/components/status';
import { isFlowFileDirty } from '@/modules/flows/core/use-flow-store';
import { ago, soon } from '@/shared/utils/time';
import { workspaceName } from '../../stores/home-store';
import { flowActions, openFlow } from '../flow-actions';

const REVEAL =
    'relative z-10 opacity-0 group-focus-within:opacity-100 group-hover:opacity-100 has-aria-expanded:opacity-100';
/** Toda la fila abre el flujo, con un solo botón de verdad. */
const COVER =
    'text-left outline-none after:absolute after:inset-0 focus-visible:after:ring-2 focus-visible:after:ring-ring/50';

function NextRun({ flow }: { flow: WorkflowSummary }) {
    const Icon = flow.nextRun ? Clock : flow.active ? Zap : Hand;
    return (
        <span className="flex min-w-0 items-center gap-1.5">
            <Icon className="size-3.5 shrink-0" />
            <span className="truncate">
                {flow.nextRun ? soon(flow.nextRun) : flow.active ? 'Automático' : 'Manual'}
            </span>
        </span>
    );
}

function LastRun({ flow }: { flow: WorkflowSummary }) {
    if (!flow.lastStatus || !flow.lastRun) return <span>Nunca</span>;
    return (
        <span className="flex min-w-0 items-center gap-1.5">
            <StatusIcon status={flow.lastStatus} />
            <span className="truncate">{flow.lastStatus === 'running' ? 'En marcha' : ago(flow.lastRun)}</span>
        </span>
    );
}

/** Donde no cabe la lista entera, sobra el workspace: el nombre del flujo es lo que se busca. */
const WORKSPACE = 'hidden @2xl:block';

export function FlowList({ flows, showWorkspace }: { flows: WorkflowSummary[]; showWorkspace: boolean }) {
    const columns = cn(
        'grid items-center gap-3 px-2',
        showWorkspace
            ? 'grid-cols-[minmax(0,1fr)_130px_120px_28px] @2xl:grid-cols-[minmax(0,1fr)_110px_130px_120px_28px]'
            : 'grid-cols-[minmax(0,1fr)_130px_120px_28px]'
    );
    return (
        <ScrollArea className="h-full">
            <div className="@container px-1 pb-2">
                <div className={cn(columns, 'h-7 text-[11px] text-muted-foreground')}>
                    <span>Nombre</span>
                    {showWorkspace && <span className={WORKSPACE}>Workspace</span>}
                    <span>Próxima</span>
                    <span>Última ejecución</span>
                </div>
                {flows.map((flow) => (
                    <FlowRow key={flow.path} flow={flow} columns={columns} showWorkspace={showWorkspace} />
                ))}
            </div>
        </ScrollArea>
    );
}

function FlowRow({ flow, columns, showWorkspace }: { flow: WorkflowSummary; columns: string; showWorkspace: boolean }) {
    const dirty = isFlowFileDirty(flow.path);
    const actions = flowActions(flow);
    return (
        <ActionsContextMenu actions={actions}>
            <div className={cn(columns, 'group relative h-8 rounded-md text-muted-foreground hover:bg-muted')}>
                <button
                    type="button"
                    title={flow.path}
                    onClick={() => openFlow(flow.path)}
                    className={cn(COVER, 'flex min-w-0 items-center gap-2 text-foreground after:rounded-md')}
                >
                    <Workflow className="size-4 shrink-0 text-primary" />
                    <span className="truncate font-medium">{flow.name}</span>
                    {dirty && (
                        <span
                            className="size-1.5 shrink-0 rounded-full bg-warning"
                            role="img"
                            aria-label="Cambios sin guardar"
                        />
                    )}
                </button>
                {showWorkspace && <span className={cn(WORKSPACE, 'truncate')}>{workspaceName(flow.workspace)}</span>}
                <NextRun flow={flow} />
                <LastRun flow={flow} />
                <span className={REVEAL}>
                    <ActionsMenu label={`Acciones de ${flow.name}`} actions={actions} />
                </span>
            </div>
        </ActionsContextMenu>
    );
}

export function FlowCard({ flow }: { flow: WorkflowSummary }) {
    const actions = flowActions(flow);
    return (
        <ActionsContextMenu actions={actions}>
            <div className="group relative rounded-lg border bg-card p-3 hover:bg-muted">
                <div className="flex items-center gap-2">
                    <Workflow className="size-4 shrink-0 text-primary" />
                    <button
                        type="button"
                        title={flow.path}
                        onClick={() => openFlow(flow.path)}
                        className={cn(COVER, 'min-w-0 flex-1 truncate font-medium after:rounded-lg')}
                    >
                        {flow.name}
                    </button>
                    <span className={cn(REVEAL, '-my-1 -mr-1')}>
                        <ActionsMenu label={`Acciones de ${flow.name}`} actions={actions} />
                    </span>
                </div>
                <p className="mt-0.5 pl-6 text-xs text-muted-foreground">{workspaceName(flow.workspace)}</p>
                <div className="mt-2 flex justify-between gap-3 pl-6 text-xs text-muted-foreground">
                    <NextRun flow={flow} />
                    <LastRun flow={flow} />
                </div>
            </div>
        </ActionsContextMenu>
    );
}
