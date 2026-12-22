import { useEffect, useMemo, useRef, type DragEvent, type MouseEvent } from 'react';
import {
    Background,
    ConnectionMode,
    Panel,
    ReactFlow,
    useNodesInitialized,
    useReactFlow,
    type AriaLabelConfig,
} from '@xyflow/react';
import { Workflow } from 'lucide-react';
import { Empty, EmptyDescription, EmptyHeader, EmptyMedia, EmptyTitle } from '@flux/ui/empty';
import { SHORTCUTS, useShortcuts } from '@/shared/shortcuts';
import { isNote, stack, type CanvasNode } from '../../core/notes';
import { useFlowStore, useFlowStoreApi } from '../../core/use-flow-store';
import { FlowNode } from '../../plugins/flow-node';
import { useNodeSpecs } from '../../plugins/specs';
import { useConnections, type CanvasEdge } from '../use-connections';
import { useEditor, useEditorLayout } from '../use-editor';
import { useNextNode } from '../use-next-node';
import { GroupNode, NoteNode } from './canvas-notes';
import { CanvasTools, FIT } from './canvas-tools';
import { FlowEdge } from './flow-edge';
import { NextNodePicker } from './next-node';
import { Overview } from './overview';
import { NODE_DRAG } from './palette';

const EDGE_TYPES = { flow: FlowEdge };
const DIRECTIONS: Record<string, string> = { up: 'arriba', down: 'abajo', left: 'la izquierda', right: 'la derecha' };
const ARIA_LABELS: Partial<AriaLabelConfig> = {
    'node.a11yDescription.default': 'Enter o Espacio elige el nodo. Suprimir lo elimina y Escape cancela.',
    'node.a11yDescription.keyboardDisabled':
        'Enter o Espacio elige el nodo. Las flechas lo mueven, Suprimir lo elimina y Escape cancela.',
    'node.a11yDescription.ariaLiveMessage': ({ direction, x, y }) =>
        `El nodo se movió hacia ${DIRECTIONS[direction] ?? direction}. Ahora está en ${x}, ${y}`,
    'edge.a11yDescription.default': 'Enter o Espacio elige la conexión. Suprimir la elimina y Escape cancela.',
    'handle.ariaLabel': 'Punto de conexión',
    'minimap.ariaLabel': 'Mapa del flujo',
};

export function Canvas() {
    const nodes = useFlowStore((s) => s.nodes);
    const notes = useFlowStore((s) => s.notes);
    const onNodesChange = useFlowStore((s) => s.onNodesChange);
    const onEdgesChange = useFlowStore((s) => s.onEdgesChange);
    const shown = useMemo(() => stack(notes, nodes), [notes, nodes]);
    const { next, dropped, clicked, close } = useNextNode();
    const connections = useConnections(dropped);
    const flow = useFlowStoreApi();
    const specs = useNodeSpecs();
    const { right, viewport } = useEditorLayout();
    const { add, arrange, openNode } = useEditor();
    const { screenToFlowPosition, flowToScreenPosition, fitView, setCenter, getZoom, setViewport } = useReactFlow();
    const ready = useNodesInitialized();
    const box = useRef<HTMLDivElement>(null);
    const settling = useRef<ReturnType<typeof setTimeout>>(undefined);
    useEffect(() => () => clearTimeout(settling.current), []);

    // `default` dibuja los nodos de un tipo que esta versión no conoce.
    const nodeTypes = useMemo(
        () => ({
            ...Object.fromEntries([...specs.map((s) => s.type), 'default'].map((type) => [type, FlowNode])),
            'canvas-note': NoteNode,
            'canvas-group': GroupNode,
        }),
        [specs]
    );

    // Encuadra una vez, al abrir. Al volver a la pestaña se queda donde estaba.
    const placed = useRef(!!viewport);
    useEffect(() => {
        if (!ready || placed.current) return;
        // Los paneles todavía están tomando su tamaño.
        const timer = setTimeout(() => {
            placed.current = true;
            fitView(FIT);
        }, 80);
        return () => clearTimeout(timer);
    }, [ready, fitView]);

    // Abrir un panel no cambia el zoom: solo mueve el lienzo si tapa el nodo elegido.
    const picked = right?.kind === 'node' ? right.id : null;
    useEffect(() => {
        if (!ready || !picked) return;
        const timer = setTimeout(() => {
            const position = flow.getState().nodes.find((node) => node.id === picked)?.position;
            const area = box.current?.getBoundingClientRect();
            if (!position || !area) return;
            const start = flowToScreenPosition(position);
            const end = flowToScreenPosition({ x: position.x + 224, y: position.y + 90 });
            if (start.x < area.left || end.x > area.right || start.y < area.top || end.y > area.bottom) {
                setCenter(position.x + 112, position.y + 45, { zoom: getZoom(), duration: 200 });
            }
        }, 60);
        return () => clearTimeout(timer);
    }, [ready, picked, flow, flowToScreenPosition, setCenter, getZoom]);

    // El panel también se abre sin tocar el lienzo (desde un aviso del sistema): ahí se marca el nodo.
    // Solo al abrirse: después se puede elegir otra cosa sin cerrarlo.
    const marked = useRef<string | null>(null);
    useEffect(() => {
        if (!ready || marked.current === picked) return;
        marked.current = picked;
        if (!picked) return;
        const { nodes, setNodes } = flow.getState();
        if (nodes.some((node) => node.id === picked && !node.selected))
            setNodes(nodes.map((node) => ({ ...node, selected: node.id === picked })));
    }, [ready, picked, flow]);

    useShortcuts({
        selectAll: () => {
            const { setNodes, setNotes } = flow.getState();
            setNodes(nodes.map((node) => ({ ...node, selected: true })));
            setNotes(notes.map((note) => ({ ...note, selected: true })));
        },
    });

    const onDrop = (event: DragEvent) => {
        event.preventDefault();
        const spec = specs.find((s) => s.type === event.dataTransfer.getData(NODE_DRAG));
        if (spec) add(spec, screenToFlowPosition({ x: event.clientX - 40, y: event.clientY - 16 }));
    };

    return (
        <div ref={box} className="h-full bg-background" onMouseDownCapture={withoutTextSelection}>
            {/* Sin los tipos de nodo todavía no hay salidas a las que unir las conexiones. */}
            {specs.length > 0 && (
                <ReactFlow<CanvasNode, CanvasEdge>
                    nodes={shown}
                    nodeTypes={nodeTypes}
                    edgeTypes={EDGE_TYPES}
                    ariaLabelConfig={ARIA_LABELS}
                    // Los puntos de un nodo valen tanto para salir como para entrar.
                    connectionMode={ConnectionMode.Loose}
                    // Con el de serie (10), en una línea corta los extremos taparían el centro.
                    reconnectRadius={6}
                    {...connections}
                    minZoom={0.3}
                    defaultViewport={viewport}
                    deleteKeyCode={SHORTCUTS.remove.keys}
                    proOptions={PRO}
                    onNodesChange={onNodesChange}
                    onEdgesChange={onEdgesChange}
                    onMove={() => clearTimeout(settling.current)}
                    onMoveEnd={(_, next) => {
                        arrange({ viewport: next });
                        // Entre dos píxeles el texto se ve borroso: al parar, el lienzo cae en uno entero.
                        // Solo al parar: si ya empezó otro movimiento, lo cortaría.
                        settling.current = setTimeout(() => {
                            const snapped = { ...next, x: Math.round(next.x), y: Math.round(next.y) };
                            if (snapped.x !== next.x || snapped.y !== next.y) setViewport(snapped);
                        }, 100);
                    }}
                    // Lo mismo con los nodos: se mueven de píxel en píxel.
                    snapToGrid
                    snapGrid={SNAP}
                    onDragOver={(event) => {
                        event.preventDefault();
                        event.dataTransfer.dropEffect = 'move';
                    }}
                    onDrop={onDrop}
                    // Un clic en un punto pone el nodo que sigue; en el resto del nodo, abre sus ajustes.
                    connectOnClick={false}
                    onNodeClick={(event, node) => isNote(node) || clicked(event, node.id) || openNode(node.id)}
                    onPaneClick={() => arrange({ right: null })}
                >
                    <Background color="color-mix(in srgb, var(--muted-foreground) 45%, transparent)" />
                    <CanvasTools />
                    <Overview />
                    {next && <NextNodePicker next={next} onClose={close} />}
                    {!shown.length && (
                        <Panel
                            position="top-center"
                            className="pointer-events-none !inset-0 !m-0 flex !transform-none items-center"
                        >
                            <Empty>
                                <EmptyHeader>
                                    <EmptyMedia variant="icon">
                                        <Workflow />
                                    </EmptyMedia>
                                    <EmptyTitle>Este flujo está vacío</EmptyTitle>
                                    <EmptyDescription>
                                        Arrastra un nodo desde la izquierda, o haz clic en él para añadirlo.
                                    </EmptyDescription>
                                </EmptyHeader>
                            </Empty>
                        </Panel>
                    )}
                </ReactFlow>
            )}
        </div>
    );
}

/**
 * Con el botón pulsado, WebKit busca en cada movimiento qué texto se elegiría, aunque aquí no se pueda
 * elegir ninguno, y para eso recorre la página: con un chat largo abierto se llevaba casi todo el tiempo de
 * un arrastre. Se evita anulando la pulsación, que también da el foco: se pone a mano.
 */
function withoutTextSelection(event: MouseEvent<HTMLElement>) {
    const target = event.target as Element;
    // Un menú abierto desde el lienzo avisa aquí sin estar dentro.
    if (event.button !== 0 || !event.currentTarget.contains(target)) return;
    if (target.closest('input, textarea, button, [contenteditable=true]')) return;
    event.preventDefault();
    (document.activeElement as HTMLElement | null)?.blur();
    target.closest<HTMLElement>('[tabindex]')?.focus({ preventScroll: true });
}

const SNAP: [number, number] = [1, 1];
const PRO = { hideAttribution: true };
