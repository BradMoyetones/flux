import { useId, useState } from 'react';
import { X } from 'lucide-react';
import { Badge } from '@flux/ui/badge';
import { Button } from '@flux/ui/button';
import { Input } from '@flux/ui/input';
import { Label } from '@flux/ui/label';
import { ScrollArea } from '@flux/ui/scroll-area';
import { Separator } from '@flux/ui/separator';
import { useFlowStore, type AppNode } from '../../core/use-flow-store';
import { ConfigForm } from '../../plugins/config-form';
import { nodeIcon, useNodeSpec } from '../../plugins/specs';

export function NodeConfigPanel({ node, onClose }: { node: AppNode; onClose: () => void }) {
    const updateNode = useFlowStore((s) => s.updateNode);
    const spec = useNodeSpec(node.type);
    const Icon = nodeIcon(spec?.icon);
    const labelId = useId();

    return (
        <div className="flex h-full w-full flex-col bg-card animate-in slide-in-from-right-4 duration-200">
            <div className="flex items-center justify-between border-b px-4 py-3">
                <div className="flex items-center gap-2">
                    <Icon className="size-4" style={{ color: spec?.color }} />
                    <h3 className="text-sm font-semibold">{spec?.label || node.type}</h3>
                </div>
                <Button variant="ghost" size="icon-sm" aria-label="Cerrar" onClick={onClose}>
                    <X />
                </Button>
            </div>

            <ScrollArea className="flex-1 overflow-y-auto">
                <div key={node.id} className="flex flex-col gap-4 p-4">
                    <div className="space-y-1.5">
                        <Label htmlFor={labelId} className="text-xs font-medium text-muted-foreground">Etiqueta visual</Label>
                        <Input
                            id={labelId}
                            value={node.data.label}
                            onChange={(e) => updateNode(node.id, { label: e.target.value })}
                        />
                    </div>
                    <NodeNameField node={node} />

                    <Separator />

                    {spec ? (
                        <ConfigForm
                            spec={spec}
                            config={node.data.config}
                            onChange={(config) => updateNode(node.id, { config })}
                        />
                    ) : (
                        <p className="text-xs text-muted-foreground">
                            Esta versión de Flux no tiene el nodo «{node.type}». Se conserva en el flujo, pero no se puede ejecutar.
                        </p>
                    )}
                </div>
            </ScrollArea>

            <div className="flex items-center justify-between border-t px-4 py-2 text-[11px] text-muted-foreground">
                <span className="font-mono">{node.id.slice(0, 8)}</span>
                <Badge variant="outline">{node.type}</Badge>
            </div>
        </div>
    );
}

/** El nombre con el que otros nodos usan el resultado de este. */
function NodeNameField({ node }: { node: AppNode }) {
    const renameNode = useFlowStore((s) => s.renameNode);
    const id = useId();
    // Solo mientras lo escrito no vale; si vale, ya está en el flujo.
    const [rejected, setRejected] = useState<{ text: string; error: string } | null>(null);

    return (
        <div className="space-y-1.5">
            <div className="flex items-center gap-2">
                <Label htmlFor={id} className="text-xs font-medium text-muted-foreground">Identificador</Label>
                <Badge variant="outline" className="font-mono font-normal">{`{{${node.data.name}.data}}`}</Badge>
            </div>
            <Input
                id={id}
                value={rejected?.text ?? node.data.name}
                onChange={(e) => {
                    const text = e.target.value.toLowerCase().replace(/[^a-z0-9_]/g, '_');
                    const error = renameNode(node.id, text);
                    setRejected(error ? { text, error } : null);
                }}
                onBlur={() => setRejected(null)}
                aria-invalid={!!rejected}
                aria-describedby={`${id}-help`}
                className="font-mono"
            />
            <p id={`${id}-help`} className={rejected ? 'text-[11px] text-destructive' : 'text-[11px] text-muted-foreground'}>
                {rejected?.error ?? 'Otros nodos usan este resultado con él. Si lo cambias, se actualizan solos.'}
            </p>
        </div>
    );
}
