import { useEffect, useMemo, useRef, type DragEvent } from 'react';
import {
    Background,
    ConnectionMode,
    Panel,
    ReactFlow,
    useNodesInitialized,
    useReactFlow,
    useViewport,
    type AriaLabelConfig,
} from '@xyflow/react';
import { Maximize, Minus, Plus, Workflow } from 'lucide-react';
import { Button } from '@flux/ui/button';
import { Empty, EmptyDescription, EmptyHeader, EmptyMedia, EmptyTitle } from '@flux/ui/empty';
import { useFlowStore, useFlowStoreApi } from '../../core/use-flow-store';
import { FlowNode } from '../../plugins/flow-node';
import { useNodeSpecs } from '../../plugins/specs';
import { useConnections } from '../use-connections';
import { useEditor, useEditorLayout } from '../use-editor';
import { FlowEdge } from './flow-edge';
import { NODE_DRAG } from './palette';

const FIT = { maxZoom: 1, padding: '6%' } as const;
const DELETE_KEYS = ['Backspace', 'Delete'];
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
};

export function Canvas() {
    const { nodes, onNodesChange, onEdgesChange } = useFlowStore();
    const connections = useConnections();
    const flow = useFlowStoreApi();
    const specs = useNodeSpecs();
    const { right, viewport } = useEditorLayout();
    const { add, arrange, openNode } = useEditor();
    const { screenToFlowPosition, flowToScreenPosition, fitView, setCenter, getZoom, setViewport } = useReactFlow();
    const ready = useNodesInitialized();
    const box = useRef<HTMLDivElement>(null);

    // `default` dibuja los nodos de un tipo que esta versión no conoce.
    const nodeTypes = useMemo(
        () => Object.fromEntries([...specs.map((s) => s.type), 'default'].map((type) => [type, FlowNode])),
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
    useEffect(() => {
        if (!ready || !picked) return;
        const { nodes, setNodes } = flow.getState();
        if (nodes.some((node) => node.id === picked && !node.selected))
            setNodes(nodes.map((node) => ({ ...node, selected: node.id === picked })));
    }, [ready, picked, flow]);

    const onDrop = (event: DragEvent) => {
        event.preventDefault();
        const spec = specs.find((s) => s.type === event.dataTransfer.getData(NODE_DRAG));
        if (spec) add(spec, screenToFlowPosition({ x: event.clientX - 40, y: event.clientY - 16 }));
    };

    return (
        <div ref={box} className="h-full bg-background">
            {/* Sin los tipos de nodo todavía no hay salidas a las que unir las conexiones. */}
            {specs.length > 0 && (
                <ReactFlow
                    nodes={nodes}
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
                    deleteKeyCode={DELETE_KEYS}
                    onNodesChange={onNodesChange}
                    onEdgesChange={onEdgesChange}
                    onMoveEnd={(_, next) => {
                        // Entre dos píxeles el texto se ve borroso: al soltar, el lienzo cae en uno entero.
                        const snapped = { ...next, x: Math.round(next.x), y: Math.round(next.y) };
                        if (snapped.x !== next.x || snapped.y !== next.y) setViewport(snapped);
                        arrange({ viewport: snapped });
                    }}
                    // Lo mismo con los nodos: se mueven de píxel en píxel.
                    snapToGrid
                    snapGrid={SNAP}
                    onDragOver={(event) => {
                        event.preventDefault();
                        event.dataTransfer.dropEffect = 'move';
                    }}
                    onDrop={onDrop}
                    onNodeClick={(_, node) => openNode(node.id)}
                    onPaneClick={() => arrange({ right: null })}
                >
                    <Background color="color-mix(in srgb, var(--muted-foreground) 45%, transparent)" />
                    <Zoom />
                    {!nodes.length && (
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

const SMOOTH = { duration: 200 };
const SNAP: [number, number] = [1, 1];

function Zoom() {
    const { zoom } = useViewport();
    const { zoomIn, zoomOut, zoomTo, fitView } = useReactFlow();
    return (
        <Panel position="bottom-left" className="!m-2 flex items-center rounded-md border bg-card p-0.5">
            <Button variant="ghost" size="icon-xs" aria-label="Alejar" onClick={() => zoomOut(SMOOTH)}>
                <Minus />
            </Button>
            <Button
                variant="ghost"
                size="xs"
                className="w-11 px-0 font-normal tabular-nums"
                title="Volver al 100 %"
                onClick={() => zoomTo(1, SMOOTH)}
            >
                {Math.round(zoom * 100)} %
            </Button>
            <Button variant="ghost" size="icon-xs" aria-label="Acercar" onClick={() => zoomIn(SMOOTH)}>
                <Plus />
            </Button>
            <Button
                variant="ghost"
                size="icon-xs"
                aria-label="Ver todo el flujo"
                title="Ver todo el flujo"
                onClick={() => fitView({ ...FIT, ...SMOOTH })}
            >
                <Maximize />
            </Button>
        </Panel>
    );
}
