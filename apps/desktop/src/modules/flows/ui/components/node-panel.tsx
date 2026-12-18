import { Play } from 'lucide-react';
import { toast } from 'sonner';
import { api } from '@flux/api';
import { Button } from '@flux/ui/button';
import { Spinner } from '@flux/ui/spinner';
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@flux/ui/tabs';
import { InlineEdit } from '@/components/inline-edit';
import { StatusIcon, statusText } from '@/components/status';
import { Tip } from '@/components/tip';
import { plain } from '@/shared/utils/plain';
import { duration } from '@/shared/utils/time';
import { useFlowStore } from '../../core/use-flow-store';
import { ConfigForm } from '../../plugins/config-form';
import { nodeIcon, useNodeSpec } from '../../plugins/specs';
import { useEditor, type NodeTab } from '../use-editor';
import { ImportDialog } from './import-dialog';
import { NodeRunView } from './node-run-view';
import { LINE_TAB, LINE_TABS, PanelHeader, PanelScroll } from './panel';

/** La configuración de un nodo y su último resultado. */
export function NodePanel({ id, tab }: { id: string; tab: NodeTab }) {
    const node = useFlowStore((s) => s.nodes.find((n) => n.id === id));
    const updateNode = useFlowStore((s) => s.updateNode);
    const renameNode = useFlowStore((s) => s.renameNode);
    const { openNode, test } = useEditor();
    const spec = useNodeSpec(node?.type);
    if (!node) return null;

    const { data } = node;
    const Icon = nodeIcon(spec?.icon);
    const rename = (text: string) => {
        const error = renameNode(id, plain(text).replace(/[^a-z0-9_]/g, '_'));
        if (error) toast.error(error);
    };

    return (
        <Tabs
            value={tab}
            onValueChange={(next) => openNode(id, next as NodeTab)}
            className="h-full gap-0 bg-background"
        >
            <PanelHeader>
                <Icon className="size-4 shrink-0" style={{ color: spec?.color }} />
                <InlineEdit
                    value={data.label || spec?.label || node.type || ''}
                    label="Cambiar el nombre"
                    onChange={(label) => updateNode(id, { label })}
                    className="font-medium"
                />
                <div className="flex-1" />
                {data.testing ? (
                    <Button
                        variant="destructive"
                        size="sm"
                        onClick={() => api.execution.stopTest(id).catch(console.error)}
                    >
                        <Spinner aria-hidden />
                        Detener
                    </Button>
                ) : (
                    spec && (
                        <Tip text="Ejecuta solo este nodo, con los datos que dejaron los anteriores">
                            <Button
                                variant="outline"
                                size="sm"
                                disabled={data.status === 'running'}
                                onClick={() => test(id)}
                            >
                                <Play />
                                Probar
                            </Button>
                        </Tip>
                    )
                )}
            </PanelHeader>
            <div className="flex h-9 shrink-0 items-center justify-between border-b px-2">
                <TabsList variant="line" className={LINE_TABS}>
                    <TabsTrigger value="config" className={LINE_TAB}>
                        Configuración
                    </TabsTrigger>
                    <TabsTrigger value="result" className={LINE_TAB}>
                        Resultado
                    </TabsTrigger>
                </TabsList>
                <Tip text={`Otros nodos leen este resultado con {{${data.name}.data}}`}>
                    <span>
                        <InlineEdit
                            value={data.name}
                            label="Cambiar el identificador"
                            onChange={rename}
                            className="max-w-32 font-mono text-xs text-muted-foreground"
                        />
                    </span>
                </Tip>
            </div>

            <TabsContent value="config" className="min-h-0">
                <PanelScroll>
                    {spec ? (
                        <>
                            {spec.import && (
                                <div className="px-3 pt-3">
                                    <ImportDialog spec={spec} onImport={(config) => updateNode(id, { config })} />
                                </div>
                            )}
                            <ConfigForm
                                fields={spec.fields}
                                config={data.config}
                                onChange={(config) => updateNode(id, { config })}
                            />
                            <ConfigForm
                                fields={spec.settings}
                                config={data.settings ?? {}}
                                onChange={(settings) => updateNode(id, { settings })}
                            />
                        </>
                    ) : (
                        <p className="p-3 text-xs text-muted-foreground">
                            Esta versión de Flux no tiene el nodo «{node.type}». Se conserva en el flujo, pero no se
                            puede ejecutar.
                        </p>
                    )}
                </PanelScroll>
            </TabsContent>

            <TabsContent value="result" className="min-h-0">
                <PanelScroll>
                    <div className="flex flex-col gap-3 p-3">
                        {data.status ? (
                            <p role="status" className="flex items-center gap-1.5 text-xs text-muted-foreground">
                                <StatusIcon status={data.status} />
                                {statusText(data.status)}
                                {data.status === 'success' && data.ms !== undefined && ` en ${duration(data.ms)}`}
                            </p>
                        ) : (
                            <p className="text-xs text-muted-foreground">
                                Prueba el nodo o ejecuta el flujo para ver su resultado.
                            </p>
                        )}
                        <NodeRunView input={data.input} output={data.output} error={data.error} />
                    </div>
                </PanelScroll>
            </TabsContent>
        </Tabs>
    );
}
