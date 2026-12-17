import { memo } from 'react';
import { Position, type NodeProps } from '@xyflow/react';
import type { NodeStatus } from '@flux/api';
import { Badge } from '@flux/ui/badge';
import { BaseHandle } from '@flux/ui/react-flow/base-handle';
import { BaseNode, BaseNodeContent, BaseNodeHeader, BaseNodeHeaderTitle } from '@flux/ui/react-flow/base-node';
import { LabeledHandle } from '@flux/ui/react-flow/labeled-handle';
import { NodeStatusIndicator } from '@flux/ui/react-flow/node-status-indicator';
import type { AppNode } from '../core/use-flow-store';
import { activeFields, fieldChoices, fieldValue, nodeIcon, useNodeSpec } from './specs';

const INDICATOR = { running: 'loading', success: 'success', error: 'error' } as const;

export const STATUS_LABELS: Record<NodeStatus, string> = {
    pending: 'En espera',
    running: 'En marcha',
    success: 'Completado',
    error: 'Error',
    cancelled: 'Cancelado',
    skipped: 'Omitido',
};

/** La tarjeta de cualquier nodo en el lienzo. Muestra los campos de `summary`. */
export const FlowNode = memo(({ type, data, selected }: NodeProps<AppNode>) => {
    const spec = useNodeSpec(type);
    const Icon = nodeIcon(spec?.icon);
    const shown = spec ? activeFields(spec.fields, data.config).filter((f) => spec.summary.includes(f.key)) : [];

    return (
        <NodeStatusIndicator status={INDICATOR[data.status as keyof typeof INDICATOR] ?? 'initial'} variant="border">
            <BaseNode className="w-64" data-selected={selected}>
                <BaseNodeHeader>
                    <div className="flex items-center gap-2">
                        <Icon size={16} style={{ color: spec?.color }} />
                        <BaseNodeHeaderTitle>{data.label || spec?.label || type}</BaseNodeHeaderTitle>
                    </div>
                </BaseNodeHeader>

                <BaseNodeContent>
                    <div className="flex flex-col gap-2 text-xs text-muted-foreground">
                        {shown.map((field) => {
                            const value = String(fieldValue(spec!.fields, field.key, data.config) ?? '');
                            if (field.kind === 'select') {
                                return (
                                    <div key={field.key} className="flex items-center justify-between">
                                        <span>{field.label}</span>
                                        <Badge variant="secondary">
                                            {fieldChoices(field, value).find((c) => c.value === value)?.label}
                                        </Badge>
                                    </div>
                                );
                            }
                            if (!value && !field.required) return null;
                            return (
                                <div key={field.key} className="truncate" title={value}>
                                    {value || `Falta: ${field.label}`}
                                </div>
                            );
                        })}

                        {data.status && (
                            <div className="mt-2 border-t pt-2">
                                {STATUS_LABELS[data.status]}
                                {data.error && (
                                    <div className="mt-1 rounded bg-destructive/10 p-1 text-destructive">{data.error}</div>
                                )}
                            </div>
                        )}
                    </div>
                </BaseNodeContent>

                <BaseHandle type="target" position={Position.Left} />
                {spec?.outputs.length ? (
                    <div className="flex flex-col gap-1 border-t py-2 text-xs">
                        {spec.outputs.map((output) => (
                            <LabeledHandle key={output.id} id={output.id} type="source" position={Position.Right} title={output.label} />
                        ))}
                    </div>
                ) : (
                    <BaseHandle type="source" position={Position.Right} />
                )}
            </BaseNode>
        </NodeStatusIndicator>
    );
});

FlowNode.displayName = 'FlowNode';
