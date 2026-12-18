import { memo } from 'react';
import { Position, type NodeProps } from '@xyflow/react';
import { Copy, Pencil, Play, Sparkles, Trash2 } from 'lucide-react';
import { cn } from 'cn';
import { Badge } from '@flux/ui/badge';
import { BaseHandle } from '@flux/ui/react-flow/base-handle';
import { BaseNode } from '@flux/ui/react-flow/base-node';
import { LabeledHandle } from '@flux/ui/react-flow/labeled-handle';
import { ActionsContextMenu, type Action } from '@/components/actions';
import { StatusIcon } from '@/components/status';
import { useChat } from '@/modules/ai/stores/chat-store';
import { shortcut } from '@/shared/utils/platform';
import { duration } from '@/shared/utils/time';
import { useFlowStoreApi, type AppNode } from '../core/use-flow-store';
import { useEditor } from '../ui/use-editor';
import { activeFields, fieldChoices, fieldValue, nodeIcon, useNodeSpec } from './specs';

/** A la altura de la cabecera, para que las conexiones salgan rectas aunque un nodo crezca. */
const HANDLE = { top: 28 };

/** La tarjeta de cualquier nodo en el lienzo. Muestra los campos de `summary`. */
export const FlowNode = memo(({ id, type, data, selected }: NodeProps<AppNode>) => {
    const spec = useNodeSpec(type);
    const flow = useFlowStoreApi();
    const { test, openNode, duplicate, askAi } = useEditor();
    // Lo que tocó la IA brilla mientras sigue trabajando.
    const glowing = useChat((s) => s.running) && !!data.ai;
    const Icon = nodeIcon(spec?.icon);

    let choice: string | undefined;
    const texts: string[] = [];
    for (const field of spec ? activeFields(spec.fields, data.config) : []) {
        if (!spec!.summary.includes(field.key)) continue;
        const value = String(fieldValue(spec!.fields, field.key, data.config) ?? '');
        if (field.kind === 'select') choice ??= fieldChoices(field, value).find((c) => c.value === value)?.label;
        else if (value || field.required) texts.push(value || `Falta: ${field.label}`);
    }

    const actions: Action[] = [
        { label: 'Probar', icon: Play, disabled: !spec || data.status === 'running', run: () => test(id) },
        { label: 'Configurar', icon: Pencil, run: () => openNode(id) },
        { label: 'Preguntar a la IA', icon: Sparkles, keys: shortcut('I'), run: () => askAi(id) },
        { label: 'Duplicar', icon: Copy, keys: shortcut('D'), run: () => duplicate(id) },
        '-',
        { label: 'Eliminar', icon: Trash2, keys: '⌫', destructive: true, run: () => flow.getState().removeNode(id) },
    ];

    return (
        <ActionsContextMenu actions={actions}>
            {/* Solo opacidad: React Flow mide los handles al montar y un transform los dejaría corridos. */}
            <div className={cn('relative', data.ai === 'new' && 'ai-fade')}>
                {data.ai && (
                    <span className="absolute -top-2.5 right-2 z-10 flex h-4.5 items-center gap-0.5 rounded-full bg-primary px-1.5 text-[10px] font-medium text-primary-foreground shadow-sm">
                        <Sparkles className="size-2.5" />
                        {data.ai === 'new' ? 'Nuevo' : 'Cambiado'}
                    </span>
                )}
                <BaseNode
                    className={cn(
                        'w-56 rounded-lg text-[13px] shadow-sm outline-none',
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
                                <StatusIcon status={data.status} />
                            </>
                        )}
                    </div>
                    {(choice || texts.length > 0) && (
                        <div className="flex items-center gap-1.5 px-2.5 pb-2 text-xs text-muted-foreground">
                            {choice && (
                                <Badge variant="secondary" className="h-4.5 px-1.5 text-[11px]">
                                    {choice}
                                </Badge>
                            )}
                            <span className="min-w-0 truncate" title={texts.join('\n')}>
                                {texts.join(' · ').replace('https://', '')}
                            </span>
                        </div>
                    )}
                    {data.error && (
                        <p
                            className="line-clamp-3 border-t px-2.5 py-1.5 text-xs wrap-anywhere text-destructive"
                            title={data.error}
                        >
                            {data.error}
                        </p>
                    )}
                    <BaseHandle type="target" position={Position.Left} style={HANDLE} />
                    {spec?.outputs.length ? (
                        <div className="border-t py-1 text-xs">
                            {spec.outputs.map((output) => (
                                <LabeledHandle
                                    key={output.id}
                                    id={output.id}
                                    type="source"
                                    position={Position.Right}
                                    title={output.label}
                                />
                            ))}
                        </div>
                    ) : (
                        <BaseHandle type="source" position={Position.Right} style={HANDLE} />
                    )}
                </BaseNode>
            </div>
        </ActionsContextMenu>
    );
});

FlowNode.displayName = 'FlowNode';
