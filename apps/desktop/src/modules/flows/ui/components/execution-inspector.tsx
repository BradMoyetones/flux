import { useCallback, useEffect, useState } from 'react';
import { AlertCircle, Ban, CheckCircle2, CircleDashed, History, MinusCircle, Trash2, type LucideIcon } from 'lucide-react';
import { toast } from 'sonner';
import { api, type NodeRunData, type NodeStatus, type RunDetail, type RunRecord, type RunStatus } from '@flux/api';
import { Badge } from '@flux/ui/badge';
import { Button } from '@flux/ui/button';
import { ScrollArea } from '@flux/ui/scroll-area';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@flux/ui/select';
import { errorMessage } from '@/shared/utils/error-message';
import { useFlowStore } from '../../core/use-flow-store';
import { STATUS_LABELS } from '../../plugins/flow-node';
import { NodeRunView } from './node-run-view';

const ICONS: Record<NodeStatus, [LucideIcon, string]> = {
    pending: [CircleDashed, 'text-muted-foreground'],
    running: [CircleDashed, 'animate-spin text-blue-500'],
    success: [CheckCircle2, 'text-green-500'],
    error: [AlertCircle, 'text-destructive'],
    cancelled: [Ban, 'text-amber-500'],
    skipped: [MinusCircle, 'text-muted-foreground'],
};

const RUN_LABELS: Record<RunStatus, string> = {
    running: 'En marcha',
    success: 'Completada',
    error: 'Error',
    cancelled: 'Cancelada',
    interrupted: 'Interrumpida',
};

const LIVE = 'live';

function runTitle(run: RunRecord) {
    const when = new Date(run.startedAt).toLocaleString('es', { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit', second: '2-digit' });
    return `${when} · ${run.trigger === 'cron' ? 'Programada' : 'Manual'} · ${RUN_LABELS[run.status]}`;
}

/** Qué pasó en cada nodo, en esta sesión o en una ejecución guardada. */
export function ExecutionInspector() {
    const workflowId = useFlowStore((s) => s.workflowId);
    const nodes = useFlowStore((s) => s.nodes);
    const [runs, setRuns] = useState<RunRecord[]>([]);
    const [run, setRun] = useState<RunDetail | null>(null);

    const load = useCallback(() => {
        api.runs.list(workflowId).then(setRuns).catch((e) => toast.error(errorMessage(e)));
    }, [workflowId]);
    useEffect(() => {
        setRun(null);
        load();
    }, [load]);

    const choose = (id: string) => {
        if (id === LIVE) return setRun(null);
        api.runs.get(id).then(setRun).catch((e) => toast.error(errorMessage(e)));
    };

    const clear = async () => {
        const ok = await api.dialog.ask(
            'Se borran las ejecuciones guardadas de este flujo. Las condiciones «ha cambiado» contarán como cambio la próxima vez.',
            { title: 'Borrar el historial', kind: 'warning', okLabel: 'Borrar', cancelLabel: 'Cancelar' },
        );
        if (!ok) return;
        try {
            await api.runs.clear(workflowId);
            setRun(null);
            load();
        } catch (e) {
            toast.error(errorMessage(e));
        }
    };

    const entries: (Partial<NodeRunData> & { id: string; label: string; name?: string; status: NodeStatus })[] = run
        ? run.nodes.map((n) => ({ ...n, id: n.nodeId, label: n.label || (nodes.find((x) => x.id === n.nodeId)?.data.label ?? 'Nodo eliminado') }))
        : nodes.flatMap(({ id, data }) => (data.status && data.status !== 'pending' ? [{ ...data, id, status: data.status }] : []));

    return (
        <div className="flex h-full w-full cursor-auto flex-col border-l bg-card select-auto">
            <div className="flex items-center gap-2 border-b px-4 py-3">
                <History className="size-4 text-primary" />
                <h3 className="flex-1 text-sm font-semibold">Ejecuciones</h3>
            </div>
            <div className="flex items-center gap-1.5 border-b p-2">
                <Select value={run?.id ?? LIVE} onValueChange={choose} onOpenChange={(open) => { if (open) load(); }}>
                    <SelectTrigger size="sm" className="min-w-0 flex-1 text-xs" aria-label="Ejecución">
                        <SelectValue />
                    </SelectTrigger>
                    <SelectContent>
                        <SelectItem value={LIVE} className="text-xs">Ahora</SelectItem>
                        {/* La elegida sigue en la lista aunque ya haya muchas más recientes. */}
                        {(run && !runs.some((r) => r.id === run.id) ? [run, ...runs] : runs).map((r) => (
                            <SelectItem key={r.id} value={r.id} className="text-xs">{runTitle(r)}</SelectItem>
                        ))}
                    </SelectContent>
                </Select>
                <Button variant="destructive" size="icon-sm" aria-label="Borrar el historial" disabled={runs.length === 0} onClick={clear}>
                    <Trash2 />
                </Button>
            </div>

            <ScrollArea className="h-10 flex-1">
                {entries.length === 0 ? (
                    <p className="p-8 text-center text-xs text-muted-foreground">
                        Ejecuta el flujo, prueba un nodo o elige una ejecución anterior.
                    </p>
                ) : (
                    <div className="flex flex-col gap-3 p-3">
                        {run?.error && <p className="text-xs text-destructive">{run.error}</p>}
                        {entries.map(({ id, label, name, status, ...data }) => {
                            const [Icon, tone] = ICONS[status];
                            return (
                                <article key={id} className="flex flex-col gap-2 rounded-lg border bg-background p-3">
                                    <header className="flex items-center gap-2">
                                        <Icon className={`size-4 shrink-0 ${tone}`} aria-label={STATUS_LABELS[status]} />
                                        <span className="min-w-0 flex-1 truncate text-sm font-medium">{label}</span>
                                        {name && <Badge variant="outline" className="font-mono">{name}</Badge>}
                                    </header>
                                    <NodeRunView {...data} />
                                </article>
                            );
                        })}
                    </div>
                )}
            </ScrollArea>
        </div>
    );
}
