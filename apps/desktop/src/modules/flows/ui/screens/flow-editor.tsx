import { useEffect } from 'react';
import { useElementSize } from '@mantine/hooks';
import { ReactFlowProvider } from '@xyflow/react';
import { AlertTriangle } from 'lucide-react';
import { Button } from '@flux/ui/button';
import { Empty, EmptyContent, EmptyDescription, EmptyHeader, EmptyMedia, EmptyTitle } from '@flux/ui/empty';
import { ResizableHandle, ResizablePanel, ResizablePanelGroup, usePanelRef } from '@flux/ui/resizable';
import { SidePanel } from '@/components/layout/sidebar';
import { useTab } from '@/shared/state/tab-context';
import { ChatPanel } from '@/modules/ai/ui/chat/chat-panel';
import { tabActions } from '@/shared/state/tabs';
import { isMac, isTyping } from '@/shared/utils/platform';
import { useFlowStore, useFlowStoreApi } from '../../core/use-flow-store';
import { BottomPanel, BottomStrip } from '../components/bottom-panel';
import { Canvas } from '../components/canvas';
import { FlowBar } from '../components/flow-bar';
import { RunDialog } from '../components/flow-inputs';
import { FlowPanel } from '../components/flow-panel';
import { NodePanel } from '../components/node-panel';
import { Palette, PaletteRail } from '../components/palette';
import { useEditor, useEditorLayout } from '../use-editor';

/** Por debajo de este ancho la paleta se queda en sus iconos. */
const ROOMY = 1100;
/** Por debajo de este, con el panel del nodo y el chat abiertos no cabe ni eso. */
const NARROW = 960;
/** Por debajo de esta altura, el panel de abajo deja sin sitio a lo que se abre a la derecha. */
const TALL = 720;

export function FlowEditor() {
    // `pathId` ya viene decodificado: es la ruta del archivo .flux.
    const { tabId, params } = useTab();
    const flow = useFlowStoreApi();
    const loaded = useFlowStore((s) => s.loaded);
    const loadError = useFlowStore((s) => s.loadError);

    // Volver a la pestaña no recarga el archivo: los cambios sin guardar siguen en el store.
    useEffect(() => {
        const { loadWorkflow, hydrateExecutionState, loadRuns } = flow.getState();
        loadWorkflow(params.pathId).then(() => {
            if (!flow.getState().loaded) return;
            hydrateExecutionState();
            loadRuns();
        });
    }, [flow, params.pathId]);

    if (loadError) {
        return (
            <Empty className="h-full bg-background">
                <EmptyHeader>
                    <EmptyMedia variant="icon">
                        <AlertTriangle className="text-warning" />
                    </EmptyMedia>
                    <EmptyTitle>No se pudo abrir el flujo</EmptyTitle>
                    <EmptyDescription>
                        {loadError}
                        <br />
                        <code className="text-xs break-all">{params.pathId}</code>
                    </EmptyDescription>
                </EmptyHeader>
                <EmptyContent>
                    <div className="flex gap-2">
                        <Button
                            variant="outline"
                            size="sm"
                            onClick={() => flow.getState().loadWorkflow(params.pathId, { force: true })}
                        >
                            Reintentar
                        </Button>
                        <Button variant="ghost" size="sm" onClick={() => tabActions.close(tabId)}>
                            Cerrar la pestaña
                        </Button>
                    </div>
                </EmptyContent>
            </Empty>
        );
    }
    if (!loaded) return <div className="h-full bg-background" />;
    return (
        <ReactFlowProvider>
            <Editor />
        </ReactFlowProvider>
    );
}

function Editor() {
    const layout = useEditorLayout();
    const { arrange, crowd } = useEditor();
    const hasNodes = useFlowStore((s) => s.nodes.length > 0);
    const right = useFlowStore((s) =>
        layout.right?.kind !== 'node' || s.nodes.some((n) => layout.right?.kind === 'node' && n.id === layout.right.id)
            ? layout.right
            : null
    );
    const { ref, width, height } = useElementSize();
    const measured = width > 0;
    const left = layout.left && !(measured && width < NARROW && right && layout.chat);
    const rail = measured && width < ROOMY;
    const crowded = height < TALL && (!!right || layout.chat);
    const bottom = (layout.bottom ?? hasNodes) && !layout.folded;
    const bottomPanel = usePanelRef();

    // Se decide al abrir: añadir el primer nodo no abre el panel.
    useEffect(() => {
        if (layout.bottom === undefined) arrange({ bottom: hasNodes });
    }, [layout.bottom, hasNodes, arrange]);

    useEffect(() => {
        if (measured) crowd(crowded);
    }, [measured, crowded, crowd]);

    useShortcuts(left, layout.chat);

    return (
        <div ref={ref} className="flex h-full flex-col">
            <FlowBar left={left} />
            <RunDialog />
            <ResizablePanelGroup orientation="vertical" className="min-h-0 flex-1">
                <ResizablePanel id="top" minSize={120} className="flex">
                    {left && rail && <PaletteRail />}
                    <ResizablePanelGroup orientation="horizontal" className="min-w-0 flex-1">
                        {left && !rail && (
                            <SidePanel>
                                <Palette />
                            </SidePanel>
                        )}
                        <ResizablePanel id="canvas" minSize={240}>
                            <Canvas />
                        </ResizablePanel>
                        {right && (
                            <>
                                <ResizableHandle />
                                <ResizablePanel id="right" defaultSize={340} minSize={300} maxSize={560}>
                                    {right.kind === 'flow' ? (
                                        <FlowPanel />
                                    ) : (
                                        <NodePanel key={right.id} id={right.id} tab={right.tab} />
                                    )}
                                </ResizablePanel>
                            </>
                        )}
                        {layout.chat && (
                            <>
                                <ResizableHandle />
                                <ResizablePanel id="chat" defaultSize={360} minSize={300} maxSize={560}>
                                    <ChatPanel />
                                </ResizablePanel>
                            </>
                        )}
                    </ResizablePanelGroup>
                </ResizablePanel>
                {bottom && (
                    <>
                        <ResizableHandle />
                        <ResizablePanel
                            id="bottom"
                            panelRef={bottomPanel}
                            defaultSize={200}
                            minSize={120}
                            maxSize="85%"
                        >
                            <BottomPanel panel={bottomPanel} />
                        </ResizablePanel>
                    </>
                )}
            </ResizablePanelGroup>
            {!bottom && (
                <div className="border-t bg-background">
                    <BottomStrip open={false} />
                </div>
            )}
        </div>
    );
}

/** Los atajos del editor. Los de toda la app están en App. */
function useShortcuts(left: boolean, chat: boolean) {
    const { save, execute, duplicate, toggleLeft, toggleBottom, toggleChat, arrange, askAi } = useEditor();
    const flow = useFlowStoreApi();
    useEffect(() => {
        const shortcuts: Record<string, () => void> = {
            s: save,
            enter: execute,
            b: () => toggleLeft(left),
            j: toggleBottom,
            d: () => duplicate(),
            f: () => arrange({ searching: true }),
            // Abierto, lo cierra; si no, lo abre con el nodo elegido como contexto.
            i: () => (chat ? toggleChat() : askAi(flow.getState().nodes.find((node) => node.selected)?.id)),
        };
        const onKeyDown = (e: KeyboardEvent) => {
            if (!(isMac() ? e.metaKey : e.ctrlKey) || e.altKey) return;
            if (document.querySelector('[role=dialog],[role=alertdialog]')) return;
            const key = e.key.toLowerCase();
            // El deshacer del flujo; escribiendo en un campo, el del propio campo (el del menú Edición).
            if ((key === 'z' || (key === 'y' && !isMac())) && !isTyping(e.target)) {
                e.preventDefault();
                const { undo, redo } = flow.getState();
                if (key === 'z' && !e.shiftKey) undo();
                else redo();
                return;
            }
            const run = !e.shiftKey && shortcuts[key];
            // Dentro del visor de resultados, Ctrl+F es el suyo.
            if (!run || (key === 'f' && e.defaultPrevented)) return;
            e.preventDefault();
            run();
        };
        window.addEventListener('keydown', onKeyDown);
        return () => window.removeEventListener('keydown', onKeyDown);
    }, [left, chat, save, execute, duplicate, toggleLeft, toggleBottom, toggleChat, arrange, askAi, flow]);
}
