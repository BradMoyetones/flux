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
import { useShortcuts } from '@/shared/shortcuts';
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

    useEditorShortcuts(left, layout.chat);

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
                                {PALETTE}
                            </SidePanel>
                        )}
                        <ResizablePanel id="canvas" minSize={240}>
                            {CANVAS}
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

/** Siempre los mismos elementos: abrir o cerrar un panel no los vuelve a dibujar. */
const PALETTE = <Palette />;
const CANVAS = <Canvas />;

/** Los atajos del editor. Los del lienzo están en él. */
function useEditorShortcuts(left: boolean, chat: boolean) {
    const { save, execute, duplicate, toggleLeft, toggleBottom, toggleChat, arrange, askAi } = useEditor();
    const flow = useFlowStoreApi();
    useShortcuts({
        save,
        execute: () => execute(),
        undo: () => flow.getState().undo(),
        redo: () => flow.getState().redo(),
        sidebar: () => toggleLeft(left),
        runs: toggleBottom,
        duplicate: () => duplicate(),
        search: () => arrange({ searching: true }),
        // Abierto, lo cierra; si no, lo abre con el nodo elegido como contexto.
        assistant: () => (chat ? toggleChat() : askAi(flow.getState().nodes.find((node) => node.selected)?.id)),
    });
}
