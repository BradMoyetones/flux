import { useEffect, useRef } from 'react';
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
import { isTyping, shortcut } from '@/shared/utils/platform';
import { duration } from '@/shared/utils/time';
import { isAutomatic, MANUAL } from '../../core/triggers';
import { useFlowStore } from '../../core/use-flow-store';
import { ConfigForm, REQUIRED } from '../../plugins/config-form';
import { EditingNodeProvider } from '../../plugins/expression/use-expression-scope';
import { fieldOfError, missingFields, nodeIcon, useNodeSpec } from '../../plugins/specs';
import { useEditor, useEditorLayout, type NodeTab } from '../use-editor';
import { FlowInputs, TriggerInputs } from './flow-inputs';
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
    useCloseOnEscape(() => arrange({ right: null }));
    const { invalid } = useEditorLayout();
    const marked = invalid?.node === id ? invalid : undefined;
    const form = useFocusFirstInvalid(marked);
    if (!node) return null;

    const { data } = node;
    const problems: Record<string, string> = {};
    if (marked && spec) {
        for (const field of missingFields(spec.fields, data.config)) problems[field.key] = REQUIRED;
        if (marked.field && data.error) problems[marked.field] ??= data.error;
    }
    const culprit = spec && data.error ? fieldOfError(spec.fields, data.config, data.error) : undefined;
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
                    <Tip
                        text={`Nombre para las expresiones: otros nodos leen su resultado con {{${data.name}.campo}}. Clic para cambiarlo.`}
                    >
                        <span className="flex items-center font-mono text-xs text-muted-foreground">
                            <span aria-hidden>{'{{'}</span>
                            <InlineEdit
                                value={data.name}
                                label="Cambiar el nombre para expresiones"
                                onChange={rename}
                                className="max-w-32"
                            />
                            <span aria-hidden>{'}}'}</span>
                        </span>
                    </Tip>
                </ScrollRow>
            </div>

            <TabsContent value="config" className="min-h-0" ref={form}>
                <EditingNodeProvider value={id}>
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
                                problems={problems}
                                onChange={(config) => {
                                    configure(id, { config });
                                    // Lo que dijo la última prueba ya no vale para lo que se está escribiendo.
                                    if (marked?.field) arrange({ invalid: undefined });
                                }}
                            />
                            {spec.type === MANUAL && (
                                <div className="border-t p-3">
                                    <FlowInputs />
                                </div>
                            )}
                            {isAutomatic(spec) && <TriggerInputs id={id} />}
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
                </EditingNodeProvider>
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
                    fix={
                        culprit && {
                            label: culprit.label,
                            go: () =>
                                arrange({
                                    right: { kind: 'node', id, tab: 'config' },
                                    invalid: { node: id, field: culprit.key },
                                }),
                        }
                    }
                />
            </TabsContent>
        </Tabs>
    );
}

/**
 * Escape cierra el panel. Escribiendo, el primero solo sale del campo; con un menú, una lista o un
 * diálogo abiertos, se cierran ellos.
 */
function useCloseOnEscape(close: () => void) {
    useEffect(() => {
        const onKeyDown = (e: KeyboardEvent) => {
            if (e.key !== 'Escape' || e.defaultPrevented) return;
            if (document.querySelector('[role=dialog],[role=alertdialog],[role=menu],[role=listbox],[data-radix-popper-content-wrapper]')) return;
            if (isTyping(e.target)) return (e.target as HTMLElement).blur();
            close();
        };
        window.addEventListener('keydown', onKeyDown);
        return () => window.removeEventListener('keydown', onKeyDown);
    }, [close]);
}

/** Al marcar los campos que no valen, el foco va al primero. */
function useFocusFirstInvalid(marked: object | undefined) {
    const form = useRef<HTMLDivElement>(null);
    useEffect(() => {
        if (!marked) return;
        const frame = requestAnimationFrame(() => {
            const field = form.current?.querySelector<HTMLElement>('[aria-invalid=true]');
            const target = field?.matches('input,textarea,[contenteditable]')
                ? field
                : field?.querySelector<HTMLElement>('input,textarea,[contenteditable=true]');
            target?.focus();
            target?.scrollIntoView({ block: 'center' });
        });
        return () => cancelAnimationFrame(frame);
    }, [marked]);
    return form;
}
