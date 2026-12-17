import { useId, useState } from 'react';
import { Play, X } from 'lucide-react';
import { api } from '@flux/api';
import { Badge } from '@flux/ui/badge';
import { Button } from '@flux/ui/button';
import { Input } from '@flux/ui/input';
import { Label } from '@flux/ui/label';
import { ScrollArea } from '@flux/ui/scroll-area';
import { Separator } from '@flux/ui/separator';
import { Spinner } from '@flux/ui/spinner';
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@flux/ui/tabs';
import { useFlowStore, type AppNode } from '../../core/use-flow-store';
import { ConfigForm } from '../../plugins/config-form';
import { STATUS_LABELS } from '../../plugins/flow-node';
import { nodeIcon, useNodeSpec } from '../../plugins/specs';
import { ImportDialog } from './import-dialog';
import { NodeRunView } from './node-run-view';

export function NodeConfigPanel({ node, onClose }: { node: AppNode; onClose: () => void }) {
    const updateNode = useFlowStore((s) => s.updateNode);
    const testNode = useFlowStore((s) => s.testNode);
    const [tab, setTab] = useState('config');
    const spec = useNodeSpec(node.type);
    const Icon = nodeIcon(spec?.icon);
    const labelId = useId();
    const { data } = node;

    const test = () => {
        setTab('result');
        testNode(node.id);
    };

    return (
        <div className="flex h-full w-full flex-col bg-card animate-in slide-in-from-right-4 duration-200">
            <div className="flex items-center gap-2 border-b px-4 py-3">
                <Icon className="size-4 shrink-0" style={{ color: spec?.color }} />
                <h3 className="min-w-0 flex-1 truncate text-sm font-semibold">{spec?.label || node.type}</h3>
                {spec && (data.testing ? (
                    <Button variant="destructive" size="sm" onClick={() => api.execution.stopTest(node.id)}>
                        <Spinner />
                        Detener
                    </Button>
                ) : (
                    <Button variant="outline" size="sm" title="Ejecuta solo este nodo, con los datos que dejaron los anteriores" onClick={test}>
                        <Play />
                        Probar
                    </Button>
                ))}
                <Button variant="ghost" size="icon-sm" aria-label="Cerrar" onClick={onClose}>
                    <X />
                </Button>
            </div>

            <Tabs value={tab} onValueChange={setTab} className="min-h-0 flex-1 gap-0">
                <TabsList variant="line" className="mx-4 mt-2">
                    <TabsTrigger value="config">Configuración</TabsTrigger>
                    <TabsTrigger value="result">Resultado</TabsTrigger>
                </TabsList>

                <TabsContent value="config" className="min-h-0">
                    <ScrollArea className="h-full">
                        <div className="flex flex-col gap-4 p-4">
                            <div className="space-y-1.5">
                                <Label htmlFor={labelId} className="text-xs font-medium text-muted-foreground">Etiqueta visual</Label>
                                <Input id={labelId} value={data.label} onChange={(e) => updateNode(node.id, { label: e.target.value })} />
                            </div>
                            <NodeNameField node={node} />

                            <Separator />

                            {spec ? (
                                <>
                                    <ImportDialog spec={spec} onImport={(config) => updateNode(node.id, { config })} />
                                    <ConfigForm fields={spec.fields} config={data.config} onChange={(config) => updateNode(node.id, { config })} />
                                    <ConfigForm
                                        fields={spec.settings}
                                        config={data.settings ?? {}}
                                        onChange={(settings) => updateNode(node.id, { settings })}
                                    />
                                </>
                            ) : (
                                <p className="text-xs text-muted-foreground">
                                    Esta versión de Flux no tiene el nodo «{node.type}». Se conserva en el flujo, pero no se puede ejecutar.
                                </p>
                            )}
                        </div>
                    </ScrollArea>
                </TabsContent>

                <TabsContent value="result" className="min-h-0">
                    <ScrollArea className="h-full">
                        <div className="flex flex-col gap-3 p-4">
                            {data.status
                                ? <p role="status" className="text-xs text-muted-foreground">{STATUS_LABELS[data.status]}</p>
                                : <p className="text-xs text-muted-foreground">Prueba el nodo o ejecuta el flujo para ver su resultado.</p>}
                            <NodeRunView input={data.input} output={data.output} error={data.error} />
                        </div>
                    </ScrollArea>
                </TabsContent>
            </Tabs>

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
