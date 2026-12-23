import { useEffect, useRef, useState } from 'react';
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
import { shortcutText, useShortcuts } from '@/shared/shortcuts';
import { isTyping } from '@/shared/utils/platform';
import { duration } from '@/shared/utils/time';
import { isAutomatic, MANUAL } from '../../core/triggers';
import type { AppNodeData } from '../../core/flow-document';
import { useFlowStore } from '../../core/use-flow-store';
import { ConfigForm, REQUIRED } from '../../plugins/config-form';
import { EditingNodeProvider } from '../../plugins/expression/use-expression-scope';
import { NODE_FORMS } from '../../plugins/node-forms';
import { fieldOfError, missingFields, nodeIcon, useNodeSpec } from '../../plugins/specs';
import { useEditor, useEditorLayout, type NodeTab } from '../use-editor';
import { FlowInputs, TriggerInputs } from './flow-inputs';
import { ImportDialog } from './import-dialog';
import { NodeRunView } from './node-run-view';
import { NodeWide, Waiting } from './node-wide';
import { LINE_TAB, LINE_TABS, PanelHeader, PanelScroll } from './panel';

/** La configuración de un nodo y su último resultado. */
export function NodePanel({ id, tab }: { id: string; tab: NodeTab }) {
    // Sin su posición: arrastrarlo con el panel abierto no redibuja el formulario.
    const type = useFlowStore((s) => s.nodes.find((n) => n.id === id)?.type);
    const data = useFlowStore((s) => s.nodes.find((n) => n.id === id)?.data);
    const renameNode = useFlowStore((s) => s.renameNode);
    const { openNode, configure, test, execute, arrange, askAi } = useEditor();
    const spec = useNodeSpec(type);
    const isExecuting = useFlowStore((s) => s.isExecuting);
    const workflowId = useFlowStore((s) => s.workflowId);
    useCloseOnEscape(() => arrange({ right: null }));
    const { invalid } = useEditorLayout();
    const marked = invalid?.node === id ? invalid : undefined;
    const [wide, setWide] = useState(false);
    const [formTab, setFormTab] = useState<string>();
    if (!data) return null;

    const problems: Record<string, string> = {};
    if (marked && spec) {
        for (const field of missingFields(spec.fields, data.config)) problems[field.key] = REQUIRED;
        if (marked.field && data.error) problems[marked.field] ??= data.error;
    }
    const culprit = spec && data.error ? fieldOfError(spec.fields, data.config, data.error) : undefined;
    const Icon = nodeIcon(spec?.icon);
    const title = data.label || spec?.label || type || '';
    const hasForm = !!spec && spec.type in NODE_FORMS;
    const rename = (text: string) => {
        const error = renameNode(id, plain(text).replace(/[^a-z0-9_]/g, '_'));
        if (error) toast.error(error);
    };

    const runButton = (size: 'sm' | 'wide') =>
        data.testing ? (
            <Button variant="destructive" size="sm" onClick={() => api.execution.stopTest(id).catch(console.error)}>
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
                        variant={size === 'wide' ? 'default' : 'outline'}
                        size="sm"
                        disabled={spec.trigger ? isExecuting : data.status === 'running'}
                        onClick={run}
                    >
                        <Play />
                        {spec.trigger ? 'Ejecutar' : 'Probar'}
                        {size === 'wide' && <span className="opacity-70">{shortcutText('testWide')}</span>}
                    </Button>
                </Tip>
            )
        );
    const run = () => (spec?.trigger ? execute(id) : test(id));
    const form = (onExpand?: () => void) => (
        <NodeForm
            id={id}
            type={type}
            data={data}
            problems={problems}
            marked={marked}
            tab={formTab}
            onTab={setFormTab}
            onExpand={onExpand}
        />
    );
    const result = (onExpand?: () => void) => (
        <NodeRunView
            input={data.input}
            output={data.output}
            error={data.error}
            readWhole={() => api.runs.whole(workflowId, id)}
            status={
                data.status ? (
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
                )
            }
            onExpand={onExpand}
            onExplain={() => {
                setWide(false);
                askAi(id);
            }}
            onSettings={
                hasForm
                    ? () => {
                          setFormTab('Ajustes');
                          arrange({ right: { kind: 'node', id, tab: 'config' } });
                      }
                    : undefined
            }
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
    );

    return (
        <Tabs
            value={tab}
            onValueChange={(next) => openNode(id, next as NodeTab)}
            className="h-full gap-0 bg-background"
        >
            <PanelHeader>
                <Icon className="size-4 shrink-0" style={{ color: spec?.color }} />
                <InlineEdit
                    value={title}
                    label="Cambiar el nombre"
                    onChange={(label) => configure(id, { label })}
                    className="font-medium"
                />
                <div className="flex-1" />
                <Tip text="Preguntar a la IA sobre este nodo" keys={shortcutText('assistant')}>
                    <Button variant="ghost" size="icon-sm" aria-label="Preguntar a la IA" onClick={() => askAi(id)}>
                        <Sparkles className="text-primary" />
                    </Button>
                </Tip>
                {runButton('sm')}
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

            <TabsContent value="config" className="min-h-0">
                {/* Ampliado, aquí se quita: dos formularios del mismo nodo se pisarían el cursor. */}
                {!wide && form(() => setWide(true))}
            </TabsContent>

            <TabsContent value="result" className="flex min-h-0 flex-col">
                {!wide && result(hasForm ? () => setWide(true) : () => arrange({ bottom: true, run: null, node: id }))}
            </TabsContent>

            {wide && (
                <NodeWide
                    title={
                        <>
                            <Icon className="size-4 shrink-0" style={{ color: spec?.color }} />
                            {title}
                        </>
                    }
                    name={data.name}
                    run={runButton('wide')}
                    onRun={run}
                    onClose={() => setWide(false)}
                    form={form()}
                    result={
                        data.output == null && !data.error ? (
                            <Waiting running={data.status === 'running' || !!data.testing} />
                        ) : (
                            result()
                        )
                    }
                />
            )}
        </Tabs>
    );
}

/** El formulario de un nodo: el suyo, si lo tiene, o el que sale de su descripción. */
function NodeForm({
    id,
    type,
    data,
    problems,
    marked,
    tab,
    onTab,
    onExpand,
}: {
    id: string;
    type: string | undefined;
    data: AppNodeData;
    problems: Record<string, string>;
    marked: { field?: string } | undefined;
    tab: string | undefined;
    onTab: (tab: string) => void;
    onExpand?: () => void;
}) {
    const spec = useNodeSpec(type);
    const { configure, arrange } = useEditor();
    const form = useFocusFirstInvalid(marked);
    const Form = spec && NODE_FORMS[spec.type];
    const change = (config: Record<string, unknown>) => {
        configure(id, { config });
        // Lo que dijo la última prueba ya no vale para lo que se está escribiendo.
        if (marked?.field) arrange({ invalid: undefined });
    };
    const changeSettings = (settings: Record<string, unknown>) => configure(id, { settings });

    return (
        <EditingNodeProvider value={id}>
            <div ref={form} className="h-full min-h-0">
                {!spec ? (
                    <p className="p-3 text-xs text-muted-foreground">
                        Esta versión de Flux no tiene el nodo «{type}». Se conserva en el flujo, pero no se puede
                        ejecutar.
                    </p>
                ) : Form ? (
                    <Form
                        spec={spec}
                        config={data.config}
                        settings={{ fields: spec.settings, config: data.settings ?? {}, onChange: changeSettings }}
                        output={data.output}
                        problems={problems}
                        tab={tab}
                        onTab={onTab}
                        onChange={change}
                        onExpand={onExpand}
                    />
                ) : (
                    <PanelScroll>
                        {spec.import && (
                            <div className="px-3 pt-3">
                                <ImportDialog spec={spec} onImport={(config) => configure(id, { config })}>
                                    <Button variant="outline" size="sm">
                                        {spec.import.label}
                                    </Button>
                                </ImportDialog>
                            </div>
                        )}
                        {!spec.fields.length && (
                            <p className="p-3 text-xs text-muted-foreground">{spec.description}</p>
                        )}
                        <ConfigForm fields={spec.fields} config={data.config} problems={problems} onChange={change} />
                        {spec.type === MANUAL && (
                            <div className="border-t p-3">
                                <FlowInputs />
                            </div>
                        )}
                        {isAutomatic(spec) && <TriggerInputs id={id} />}
                        <ConfigForm fields={spec.settings} config={data.settings ?? {}} onChange={changeSettings} />
                    </PanelScroll>
                )}
            </div>
        </EditingNodeProvider>
    );
}

/**
 * Escape cierra el panel. Escribiendo, el primero solo sale del campo; con un menú, una lista o un
 * diálogo abiertos, se cierran ellos.
 */
function useCloseOnEscape(close: () => void) {
    useShortcuts({
        closePanel: ({ target }) => {
            if (document.querySelector('[data-radix-popper-content-wrapper]')) return;
            if (isTyping(target)) (target as HTMLElement).blur();
            else close();
        },
    });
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
