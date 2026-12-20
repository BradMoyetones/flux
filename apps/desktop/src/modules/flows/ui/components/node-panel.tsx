import { Play, Sparkles } from 'lucide-react';
import { toast } from 'sonner';
import { api } from '@flux/api';
import { Button } from '@flux/ui/button';
import { Spinner } from '@flux/ui/spinner';
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@flux/ui/tabs';
import { InlineEdit } from '@/components/inline-edit';
import { ScrollRow } from '@/components/scroll-row';
import { StatusIcon, statusText } from '@/components/status';
import { Tip } from '@/components/tip';
import { plain } from '@/shared/utils/plain';
import { shortcut } from '@/shared/utils/platform';
import { duration } from '@/shared/utils/time';
import { MANUAL, SCHEDULE } from '../../core/triggers';
import { useFlowStore } from '../../core/use-flow-store';
import { ConfigForm } from '../../plugins/config-form';
import { nodeIcon, useNodeSpec } from '../../plugins/specs';
import { useEditor, type NodeTab } from '../use-editor';
import { FlowInputs, ScheduleInputs } from './flow-inputs';
import { ImportDialog } from './import-dialog';
import { NodeRunView } from './node-run-view';
import { LINE_TAB, LINE_TABS, PanelHeader, PanelScroll } from './panel';

/** La configuración de un nodo y su último resultado. */
export function NodePanel({ id, tab }: { id: string; tab: NodeTab }) {
    const node = useFlowStore((s) => s.nodes.find((n) => n.id === id));
    const renameNode = useFlowStore((s) => s.renameNode);
    const { openNode, configure, test, execute, arrange, askAi } = useEditor();
    const spec = useNodeSpec(node?.type);
    const isExecuting = useFlowStore((s) => s.isExecuting);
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
                    onChange={(label) => configure(id, { label })}
                    className="font-medium"
                />
                <div className="flex-1" />
                <Tip text="Preguntar a la IA sobre este nodo" keys={shortcut('I')}>
                    <Button variant="ghost" size="icon-sm" aria-label="Preguntar a la IA" onClick={() => askAi(id)}>
                        <Sparkles className="text-primary" />
                    </Button>
                </Tip>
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
                        <Tip
                            text={
                                spec.trigger
                                    ? 'Ejecuta ahora lo que cuelga de este nodo'
                                    : 'Ejecuta solo este nodo, con los datos que dejaron los anteriores'
                            }
                        >
                            <Button
                                variant="outline"
                                size="sm"
                                disabled={spec.trigger ? isExecuting : data.status === 'running'}
                                onClick={() => (spec.trigger ? execute(id) : test(id))}
                            >
                                <Play />
                                {spec.trigger ? 'Ejecutar' : 'Probar'}
                            </Button>
                        </Tip>
                    )
                )}
            </PanelHeader>
            <div className="flex h-9 shrink-0 border-b">
                <ScrollRow className="justify-between gap-2 px-2">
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
                </ScrollRow>
            </div>

            <TabsContent value="config" className="min-h-0">
                <PanelScroll>
                    {spec ? (
                        <>
                            {spec.import && (
                                <div className="px-3 pt-3">
                                    <ImportDialog spec={spec} onImport={(config) => configure(id, { config })} />
                                </div>
                            )}
                            {!spec.fields.length && (
                                <p className="p-3 text-xs text-muted-foreground">{spec.description}</p>
                            )}
                            <ConfigForm
                                fields={spec.fields}
                                config={data.config}
                                onChange={(config) => configure(id, { config })}
                            />
                            {spec.type === MANUAL && (
                                <div className="border-t p-3">
                                    <FlowInputs />
                                </div>
                            )}
                            {spec.type === SCHEDULE && <ScheduleInputs id={id} />}
                            <ConfigForm
                                fields={spec.settings}
                                config={data.settings ?? {}}
                                onChange={(settings) => configure(id, { settings })}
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

            <TabsContent value="result" className="flex min-h-0 flex-col">
                {data.status ? (
                    <p
                        role="status"
                        className="flex shrink-0 items-center gap-1.5 px-3 pt-3 pb-1 text-xs text-muted-foreground"
                    >
                        <StatusIcon status={data.status} />
                        {statusText(data.status)}
                        {data.status === 'success' && data.ms !== undefined && ` en ${duration(data.ms)}`}
                    </p>
                ) : (
                    <p className="p-3 text-xs text-muted-foreground">
                        Prueba el nodo o ejecuta el flujo para ver su resultado.
                    </p>
                )}
                <NodeRunView
                    input={data.input}
                    output={data.output}
                    error={data.error}
                    onExpand={() => arrange({ bottom: true, run: null, node: id })}
                    onExplain={() => askAi(id)}
                />
            </TabsContent>
        </Tabs>
    );
}
