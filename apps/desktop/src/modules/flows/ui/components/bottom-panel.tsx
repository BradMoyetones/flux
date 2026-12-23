import { useEffect, useState, type ReactNode } from 'react';
import {
    ChevronDown,
    ChevronUp,
    Clock,
    Cloud,
    FolderSearch,
    Hand,
    Maximize2,
    MessageCircle,
    Minimize2,
    PanelBottom,
    Trash2,
    Webhook,
    Workflow,
    type LucideIcon,
} from 'lucide-react';
import { toast } from 'sonner';
import { cn } from 'cn';
import { api, type NodeRunData, type NodeStatus, type RunDetail, type RunRecord } from '@flux/api';
import { Button } from '@flux/ui/button';
import { Empty, EmptyDescription } from '@flux/ui/empty';
import type { usePanelRef } from '@flux/ui/resizable';
import { ScrollArea } from '@flux/ui/scroll-area';
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@flux/ui/tabs';
import { confirmAction } from '@/components/confirm-dialog';
import { ScrollRow } from '@/components/scroll-row';
import { StatusIcon } from '@/components/status';
import { Tip } from '@/components/tip';
import { useMinute } from '@/shared/hooks/use-minute';
import { errorMessage } from '@/shared/utils/error-message';
import { shortcutText } from '@/shared/shortcuts';
import { ago, between, clock, duration } from '@/shared/utils/time';
import { useFlowStore, useNodesContent } from '../../core/use-flow-store';
import { useEditor, useEditorLayout } from '../use-editor';
import { Console } from './console';
import { NodeRunView } from './node-run-view';
import { LINE_TAB, LINE_TABS } from './panel';
import { RoundPicker, useRounds } from './round-picker';

/** La barra del panel de abajo. Cerrado, dice cómo fue la última ejecución. */
export function BottomStrip({
    open,
    children,
    onDoubleClick,
}: {
    open: boolean;
    children?: ReactNode;
    onDoubleClick?: () => void;
}) {
    useMinute();
    const { toggleBottom } = useEditor();
    const last = useFlowStore((s) => s.runs[0]) as RunRecord | undefined;
    const isExecuting = useFlowStore((s) => s.isExecuting);
    const label = open ? 'Ocultar el panel' : 'Mostrar el panel';

    return (
        <div
            className="flex h-8 shrink-0"
            // Como en los paneles de los editores de código: doble clic en la barra para ampliar.
            onDoubleClick={(event) => !(event.target as Element).closest('button') && onDoubleClick?.()}
        >
            <ScrollRow className="gap-2 px-2">
                {open ? (
                    <TabsList variant="line" className={LINE_TABS}>
                        <TabsTrigger value="runs" className={LINE_TAB}>
                            Ejecuciones
                        </TabsTrigger>
                        <TabsTrigger value="console" className={LINE_TAB}>
                            Consola
                        </TabsTrigger>
                    </TabsList>
                ) : (
                    <>
                        <Button variant="ghost" size="xs" onClick={toggleBottom}>
                            <PanelBottom />
                            Ejecuciones y consola
                        </Button>
                        {(isExecuting || last) && (
                            <span className="flex items-center gap-1.5 text-xs text-muted-foreground">
                                <StatusIcon status={isExecuting ? 'running' : last!.status} />
                                {isExecuting ? 'En marcha' : `Última ${ago(last!.startedAt)}`}
                            </span>
                        )}
                    </>
                )}
                <div className="flex-1" />
                {children}
                <Tip text={label} keys={shortcutText('runs')} side="top">
                    <Button variant="ghost" size="icon-xs" aria-label={label} onClick={toggleBottom}>
                        {open ? <ChevronDown /> : <ChevronUp />}
                    </Button>
                </Tip>
            </ScrollRow>
        </div>
    );
}

/** Lo que crece el panel al ampliarlo. */
const MAX = '85%';

export function BottomPanel({ panel }: { panel: ReturnType<typeof usePanelRef> }) {
    const { arrange } = useEditor();
    const [tab, setTab] = useState('runs');
    // El alto de antes de ampliar, para volver a él.
    const [restore, setRestore] = useState<number | null>(null);
    const toggleMax = () => {
        const handle = panel.current;
        if (!handle) return;
        if (restore === null) {
            setRestore(handle.getSize().inPixels);
            handle.resize(MAX);
        } else {
            handle.resize(restore);
            setRestore(null);
        }
    };
    const maxLabel = restore === null ? 'Ampliar el panel' : 'Volver al tamaño de antes';
    const workflowId = useFlowStore((s) => s.workflowId);
    const loadRuns = useFlowStore((s) => s.loadRuns);
    const empty = useFlowStore((s) => s.runs.length === 0);

    const clear = async () => {
        const ok = await confirmAction({
            title: 'Borrar las ejecuciones guardadas',
            message: 'Las condiciones «ha cambiado» contarán como cambio la próxima vez.',
            action: 'Borrar',
        });
        if (!ok) return;
        try {
            await api.runs.clear(workflowId);
            arrange({ run: null });
            await loadRuns();
        } catch (error) {
            toast.error('No se pudo borrar el historial', { description: errorMessage(error) });
        }
    };

    return (
        <Tabs value={tab} onValueChange={setTab} className="h-full gap-0 bg-background">
            <BottomStrip open onDoubleClick={toggleMax}>
                {tab === 'runs' && (
                    <Button variant="destructive" size="xs" disabled={empty} onClick={clear}>
                        <Trash2 />
                        Borrar historial
                    </Button>
                )}
                <Tip text={maxLabel} side="top">
                    <Button variant="ghost" size="icon-xs" aria-label={maxLabel} onClick={toggleMax}>
                        {restore === null ? <Maximize2 /> : <Minimize2 />}
                    </Button>
                </Tip>
            </BottomStrip>
            <TabsContent value="runs" className="min-h-0 border-t">
                <Runs />
            </TabsContent>
            <TabsContent value="console" className="min-h-0 border-t">
                <Console />
            </TabsContent>
        </Tabs>
    );
}

interface Entry extends Partial<NodeRunData> {
    id: string;
    label: string;
    status: NodeStatus;
    ms?: number;
}

const NOT_RUN: Partial<Record<NodeStatus, string>> = {
    pending: 'Todavía no le toca.',
    cancelled: 'No se ejecutó: el flujo se detuvo antes.',
    skipped: 'No se ejecutó: el flujo no llegó hasta este nodo.',
};

/** Quién lanzó una ejecución. */
const TRIGGERS: Record<string, { icon: LucideIcon; label: string }> = {
    manual: { icon: Hand, label: 'Manual' },
    cron: { icon: Clock, label: 'Programada' },
    folder: { icon: FolderSearch, label: 'Por un archivo' },
    whatsapp: { icon: MessageCircle, label: 'Por un mensaje' },
    google: { icon: Cloud, label: 'Desde Google' },
    webhook: { icon: Webhook, label: 'Por un webhook' },
    workflow: { icon: Workflow, label: 'Desde otro flujo' },
};

function TriggerIcon({ trigger }: { trigger: string }) {
    const { icon: Icon, label } = TRIGGERS[trigger] ?? TRIGGERS.manual;
    return <Icon className="size-3 text-muted-foreground" aria-label={label} />;
}

const row = (active: boolean) =>
    cn(
        'flex h-7 w-full items-center gap-2 rounded-md px-2 text-left outline-none focus-visible:ring-2 focus-visible:ring-ring/50',
        active ? 'bg-accent text-accent-foreground' : 'hover:bg-muted'
    );

/** Las ejecuciones, los nodos de la elegida y qué recibió y devolvió cada uno. */
function Runs() {
    const { arrange } = useEditor();
    const { run: chosen, node: picked } = useEditorLayout();
    const runs = useFlowStore((s) => s.runs);
    const nodes = useNodesContent();
    const isExecuting = useFlowStore((s) => s.isExecuting);
    const tested = useFlowStore((s) => s.tested);

    const live = isExecuting || tested;
    // Sin elegir ninguna se sigue la de ahora o, si no hay, la última.
    const runId = runs.some((run) => run.id === chosen) ? chosen : live ? null : (runs[0]?.id ?? null);
    const run = useRun(runId);

    if (!runs.length && !live) {
        return (
            <Empty className="h-full">
                <EmptyDescription>Este flujo todavía no se ha ejecutado.</EmptyDescription>
            </Empty>
        );
    }

    const entries: Entry[] = runId
        ? (run?.nodes ?? []).map((node) => ({
              ...node,
              id: node.nodeId,
              label: node.label || (nodes.find((n) => n.id === node.nodeId)?.data.label ?? 'Nodo eliminado'),
              ms: between(node.startedAt, node.finishedAt),
          }))
        : nodes.flatMap(({ id, data }) => (data.status ? [{ ...data, id, status: data.status }] : []));
    const entry =
        entries.find((e) => e.id === picked) ??
        // Antes el que detuvo el flujo que uno que falló y se dejó pasar.
        entries.find((e) => e.status === 'error' && run?.error?.includes(`«${e.label}»`)) ??
        entries.find((e) => e.status === 'error') ??
        entries.filter((e) => !NOT_RUN[e.status]).pop() ??
        entries[0];

    return (
        <div className="grid h-full grid-cols-[190px_210px_minmax(0,1fr)] divide-x">
            <ScrollArea className="min-h-0">
                <div className="p-1" role="group" aria-label="Ejecuciones guardadas">
                    {live && (
                        <button
                            type="button"
                            aria-current={!runId}
                            className={row(!runId)}
                            onClick={() => arrange({ run: null })}
                        >
                            <StatusIcon
                                status={isExecuting ? 'running' : 'success'}
                                className={isExecuting ? '' : 'text-muted-foreground'}
                            />
                            {isExecuting ? 'En marcha' : 'Pruebas'}
                        </button>
                    )}
                    {runs
                        // La que está en marcha ya tiene su fila.
                        .filter((r) => !(isExecuting && r.status === 'running'))
                        .map((r) => (
                            <button
                                key={r.id}
                                type="button"
                                aria-current={runId === r.id}
                                className={row(runId === r.id)}
                                onClick={() => arrange({ run: r.id })}
                            >
                                <StatusIcon status={r.status} />
                                <span className="flex-1 truncate tabular-nums">
                                    {clock(r.startedAt)}{' '}
                                    <span className="text-xs text-muted-foreground">{ago(r.startedAt)}</span>
                                </span>
                                <TriggerIcon trigger={r.trigger} />
                            </button>
                        ))}
                </div>
            </ScrollArea>
            <ScrollArea className="min-h-0">
                <div className="p-1" role="group" aria-label="Nodos de la ejecución">
                    {entries.map((e) => (
                        <button
                            key={e.id}
                            type="button"
                            aria-current={entry.id === e.id}
                            className={row(entry.id === e.id)}
                            onClick={() => arrange({ node: e.id })}
                        >
                            <StatusIcon status={e.status} />
                            <span className="flex-1 truncate">{e.label}</span>
                            <span className="text-[11px] text-muted-foreground tabular-nums">
                                {e.status === 'skipped' ? 'Omitido' : e.ms !== undefined && duration(e.ms)}
                            </span>
                        </button>
                    ))}
                </div>
            </ScrollArea>
            <div className="flex min-h-0 flex-col">
                {runId && run?.error && !entries.some((e) => e.error) && (
                    <p className="p-2 text-xs text-destructive">{run.error}</p>
                )}
                {entry && <NodeResult key={`${runId}:${entry.id}`} runId={runId} entry={entry} />}
            </div>
        </div>
    );
}

/** Qué recibió y qué devolvió un nodo. Si se repitió, en la vuelta que se elija: de entrada, la que falló. */
function NodeResult({ runId, entry }: { runId: string | null; entry: Entry }) {
    const rounds = useRounds(runId, entry.id);
    const [chosen, setChosen] = useState<number>();
    const picked =
        chosen ??
        Math.max(
            rounds.findIndex((r) => r.status === 'error'),
            0
        );
    const { status, input, output, error } = rounds[picked] ?? entry;
    const workflowId = useFlowStore((s) => s.workflowId);
    const readWhole = () =>
        api.runs.whole(workflowId, entry.id, runId ? { id: runId, round: rounds[picked]?.round } : undefined);
    return (
        <>
            {rounds.length > 0 && <RoundPicker rounds={rounds} picked={picked} onPick={setChosen} />}
            {NOT_RUN[status] ? (
                <p className="p-2 text-xs text-muted-foreground">{NOT_RUN[status]}</p>
            ) : (
                <div className="min-h-0 flex-1">
                    <NodeRunView input={input} output={output} error={error} readWhole={readWhole} />
                </div>
            )}
        </>
    );
}

/** El detalle de una ejecución guardada. */
function useRun(id: string | null) {
    const [run, setRun] = useState<RunDetail | null>(null);
    useEffect(() => {
        if (!id) return;
        let current = true;
        api.runs.get(id).then(
            (next) => current && setRun(next),
            (error) => toast.error('No se pudo leer la ejecución', { description: errorMessage(error) })
        );
        return () => {
            current = false;
        };
    }, [id]);
    return run?.id === id ? run : null;
}
