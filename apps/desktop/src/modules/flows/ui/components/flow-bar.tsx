import { Clock, Hand, PanelLeft, Play, Save, Settings2, Square } from 'lucide-react';
import { Button } from '@flux/ui/button';
import { ActionsMenu } from '@/components/actions';
import { InlineEdit } from '@/components/inline-edit';
import { Tip } from '@/components/tip';
import { useHomeStore, workspaceName } from '@/modules/home/stores/home-store';
import { fileActions } from '@/modules/home/ui/flow-actions';
import { useMinute } from '@/shared/hooks/use-minute';
import { useTabId } from '@/shared/state/tab-context';
import { shortcut } from '@/shared/utils/platform';
import { soon } from '@/shared/utils/time';
import { useFlowDirty, useFlowStore, type FlowState } from '../../core/use-flow-store';
import { useEditor } from '../use-editor';

function whenItRuns({ trigger, savedTrigger, schedule }: FlowState): string {
    if (trigger.type !== 'cron') return 'Manual';
    if (schedule) return schedule.nextRun ? `Programado · próxima ${soon(schedule.nextRun)}` : 'Programado';
    return savedTrigger.type === 'cron' ? 'Programado · en pausa' : 'Programado · se activa al guardar';
}

export function FlowBar({ left }: { left: boolean }) {
    useMinute();
    const { save, execute, arrange, toggleLeft } = useEditor();
    const dirty = useFlowDirty(useTabId());
    const path = useFlowStore((s) => s.workflowPath)!;
    const name = useFlowStore((s) => s.workflowName);
    const empty = useFlowStore((s) => s.nodes.length === 0);
    const scheduled = useFlowStore((s) => s.trigger.type === 'cron');
    const when = useFlowStore(whenItRuns);
    const isExecuting = useFlowStore((s) => s.isExecuting);
    const setWorkflowName = useFlowStore((s) => s.setWorkflowName);
    const stopWorkflow = useFlowStore((s) => s.stopWorkflow);
    const workspace = useHomeStore((s) => s.workflows.find((flow) => flow.path === path)?.workspace);
    const openSettings = () => arrange({ right: { kind: 'flow' } });

    return (
        <div className="flex h-9 shrink-0 items-center gap-1 border-b bg-background px-1.5">
            <Tip text={left ? 'Ocultar los nodos' : 'Mostrar los nodos'} keys={shortcut('B')}>
                <Button
                    variant="ghost"
                    size="icon-sm"
                    aria-pressed={left}
                    aria-label="Nodos"
                    onClick={() => toggleLeft(left)}
                >
                    <PanelLeft />
                </Button>
            </Tip>
            <InlineEdit
                value={name}
                label="Cambiar el nombre"
                onChange={setWorkflowName}
                className="max-w-60 font-medium"
            />
            {workspace && <span className="truncate text-xs text-muted-foreground">{workspaceName(workspace)}</span>}
            <Tip text="Cuándo se ejecuta">
                <Button
                    variant="ghost"
                    size="xs"
                    className="ml-1 font-normal text-muted-foreground"
                    onClick={openSettings}
                >
                    {scheduled ? <Clock /> : <Hand />}
                    {when}
                </Button>
            </Tip>
            <div className="flex-1" />
            <Tip text="Guardar" keys={shortcut('S')}>
                <Button variant="outline" size="sm" disabled={!dirty} onClick={save}>
                    <Save />
                    {dirty ? 'Guardar' : 'Guardado'}
                </Button>
            </Tip>
            {isExecuting ? (
                <Button variant="destructive" size="sm" onClick={stopWorkflow}>
                    <Square />
                    Detener
                </Button>
            ) : (
                <Tip text="Ejecutar el flujo" keys={shortcut('↵')}>
                    <Button size="sm" disabled={empty} onClick={execute}>
                        <Play />
                        Ejecutar
                    </Button>
                </Tip>
            )}
            <ActionsMenu
                label="Más acciones del flujo"
                actions={[
                    { label: 'Ajustes del flujo', icon: Settings2, run: openSettings },
                    ...fileActions({ name, path }),
                ]}
            />
        </div>
    );
}
