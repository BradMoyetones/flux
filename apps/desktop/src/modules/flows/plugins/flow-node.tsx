import { memo } from 'react';
import type { NodeProps } from '@xyflow/react';
import { Copy, Pencil, Play, Sparkles, Trash2 } from 'lucide-react';
import { cn } from 'cn';
import { Badge } from '@flux/ui/badge';
import { BaseNode } from '@flux/ui/react-flow/base-node';
import { ActionsContextMenu, type Action } from '@/components/actions';
import { StatusIcon } from '@/components/status';
import { useChat } from '@/modules/ai/stores/chat-store';
import { LostAccount } from '@/modules/connections/lost-account';
import { shortcutText } from '@/shared/shortcuts';
import { duration } from '@/shared/utils/time';
import type { AppNode } from '../core/flow-document';
import { outputsOf } from '../core/outputs';
import { useFlowStoreApi } from '../core/use-flow-store';
import { useEditor } from '../ui/use-editor';
import { NodeHandles, NodeOutputs } from './node-handles';
import { accountOf, activeFields, fieldChoices, fieldValue, nodeIcon, useNodeSpec } from './specs';
import { describeSchedule, parseCron } from './schedule';

/** La tarjeta de cualquier nodo en el lienzo. Muestra los campos de `summary`. */
export const FlowNode = memo(({ id, type, data, selected }: NodeProps<AppNode>) => {
    const spec = useNodeSpec(type);
    const flow = useFlowStoreApi();
    const { test, execute, openNode, duplicate, askAi } = useEditor();
    // Lo que tocó la IA brilla mientras sigue trabajando.
    const glowing = useChat((s) => s.running) && !!data.ai;
    const Icon = nodeIcon(spec?.icon);
    const outputs = outputsOf(spec, data);
    const used = accountOf(spec, data.config);

    // En el orden de los campos, para que se lea como una frase: «total» [es mayor que] «100».
    const summary: { text: string; choice: boolean }[] = [];
    for (const field of spec ? activeFields(spec.fields, data.config) : []) {
        if (!spec!.summary.includes(field.key)) continue;
        const value = String(fieldValue(spec!.fields, field.key, data.config) ?? '');
        const choice = field.kind === 'select';
        const schedule = field.kind === 'custom' && field.component === 'cron' && parseCron(value);
        const text = choice
            ? fieldChoices(field, value).find((c) => c.value === value)?.label
            : schedule
              ? describeSchedule(schedule)
              : value.replace('https://', '') || (field.required && `Falta: ${field.label}`);
        const last = summary.at(-1);
        if (!text) continue;
        if (last && !last.choice && !choice) last.text += ` · ${text}`;
        else summary.push({ text, choice });
    }

    const actions: Action[] = [
        spec?.trigger
            ? { label: 'Ejecutar desde aquí', icon: Play, run: () => execute(id) }
            : { label: 'Probar', icon: Play, disabled: !spec || data.status === 'running', run: () => test(id) },
        { label: 'Configurar', icon: Pencil, run: () => openNode(id) },
        { label: 'Preguntar a la IA', icon: Sparkles, keys: shortcutText('assistant'), run: () => askAi(id) },
        { label: 'Duplicar', icon: Copy, keys: shortcutText('duplicate'), run: () => duplicate(id) },
        '-',
        {
            label: 'Eliminar',
            icon: Trash2,
            keys: shortcutText('remove'),
            destructive: true,
            run: () => flow.getState().removeNode(id),
        },
    ];

    return (
        <ActionsContextMenu actions={actions}>
            {/* Solo opacidad: React Flow mide los handles al montar y un transform los dejaría corridos. */}
            <div className={cn('group/node relative', data.ai === 'new' && 'ai-fade')}>
                {data.ai && (
                    <span className="absolute -top-2.5 right-2 z-10 flex h-4.5 items-center gap-0.5 rounded-full bg-primary px-1.5 text-[10px] font-medium text-primary-foreground shadow-sm">
                        <Sparkles className="size-2.5" />
                        {data.ai === 'new' ? 'Nuevo' : 'Cambiado'}
                    </span>
                )}
                <BaseNode
                    className={cn(
                        'w-56 rounded-lg text-[13px] shadow-sm outline-none',
                        // Se reconoce de un vistazo por dónde empieza el flujo.
                        spec?.trigger && 'rounded-l-3xl pl-1.5',
                        data.status === 'error' && 'border-destructive',
                        data.status === 'running' && 'border-primary',
                        data.status === 'skipped' && 'opacity-60',
                        selected && 'ring-2 ring-primary/40',
                        glowing && 'ai-glow'
                    )}
                >
                    <div className="flex h-8 items-center gap-2 px-2.5">
                        <Icon className="size-4 shrink-0" style={{ color: spec?.color }} />
                        <span className="min-w-0 flex-1 truncate font-medium">{data.label || spec?.label || type}</span>
                        {data.status && data.status !== 'pending' && (
                            <>
                                {data.status === 'success' && data.ms !== undefined && (
                                    <span className="text-[11px] text-muted-foreground tabular-nums">
                                        {duration(data.ms)}
                                    </span>
                                )}
                                {data.status === 'running' && data.progress && (
                                    <span className="text-[11px] text-muted-foreground tabular-nums">
                                        {data.progress.done} de {data.progress.total}
                                    </span>
                                )}
                                <StatusIcon status={data.status} />
                            </>
                        )}
                    </div>
                    {summary.length > 0 && (
                        <div className="flex flex-wrap items-center gap-x-1.5 gap-y-1 px-2.5 pb-2 text-xs text-muted-foreground">
                            {summary.map(({ text, choice }, index) =>
                                choice ? (
                                    <Badge key={index} variant="secondary" className="h-4.5 px-1.5 text-[11px]">
                                        {text}
                                    </Badge>
                                ) : (
                                    <span
                                        key={index}
                                        title={text}
                                        // El último cabe en lo que queda de línea; los de antes no se recortan por él.
                                        className={cn(
                                            'truncate',
                                            index === summary.length - 1 ? 'min-w-6 flex-1 basis-0' : 'max-w-full'
                                        )}
                                    >
                                        {text}
                                    </span>
                                )
                            )}
                        </div>
                    )}
                    {used && !data.error && (
                        <LostAccount connector={used.connector} value={used.account} onFix={() => openNode(id)} />
                    )}
                    {data.error && (
                        // El margen va por fuera: dentro asomaría la línea que se corta.
                        <div className="border-t px-2.5 py-1.5">
                            <p
                                className={cn(
                                    'line-clamp-3 text-xs wrap-anywhere',
                                    data.status === 'skipped' ? 'text-muted-foreground' : 'text-destructive'
                                )}
                                title={data.error}
                            >
                                {data.error}
                            </p>
                        </div>
                    )}
                    <NodeOutputs outputs={outputs} />
                    <NodeHandles id={id} outputs={outputs} />
                </BaseNode>
            </div>
        </ActionsContextMenu>
    );
});

FlowNode.displayName = 'FlowNode';
