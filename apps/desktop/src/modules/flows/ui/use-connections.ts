import { useMemo, useRef, useState } from 'react';
import { MarkerType, type Connection, type Edge, type FinalConnectionState, type ReactFlowProps } from '@xyflow/react';
import { toast } from 'sonner';
import type { NodeSpec } from '@flux/api';
import { connectionProblem, sidesOf } from '../core/connections';
import type { AppEdge, AppNode, EdgeSides } from '../core/flow-document';
import { nodeOutputs } from '../core/outputs';
import { handleId, parseHandle } from '../core/sides';
import { useFlowStore, useFlowStoreApi, type FlowStoreApi } from '../core/use-flow-store';
import { useNodeSpecs } from '../plugins/specs';

/** Una conexión tal como se dibuja: sabe por qué lados va, qué dice su etiqueta y si el ratón está encima. */
export type CanvasEdge = Edge<EdgeSides & { label?: string; pointed?: boolean }, 'flow'>;

const arrow = (color: string) => ({ type: MarkerType.ArrowClosed, width: 16, height: 16, color });
const ARROW = arrow('var(--edge)');
const ARROW_SELECTED = arrow('var(--primary)');

// Al mover un nodo solo se redibujan las líneas que cambian: las demás siguen siendo el mismo objeto.
const drawn = new WeakMap<AppEdge, { key: string; edge: CanvasEdge }>();

function draw(edge: AppEdge, from: AppNode, to: AppNode, specs: NodeSpec[], pointed: boolean): CanvasEdge {
    const sides = sidesOf(edge, from, to);
    const output = nodeOutputs(specs, from).find((o) => o.id === (edge.sourceHandle ?? null));
    const { status } = to.data;
    const key = [sides.from, sides.to, output?.label, status, from.data.label, to.data.label, pointed].join('|');

    const before = drawn.get(edge);
    if (before?.key === key) return before.edge;

    const next: CanvasEdge = {
        id: edge.id,
        type: 'flow',
        source: edge.source,
        target: edge.target,
        selected: edge.selected,
        sourceHandle: handleId(sides.from, output?.id),
        targetHandle: sides.to,
        markerEnd: edge.selected ? ARROW_SELECTED : ARROW,
        animated: status === 'running',
        // El camino que no se siguió en la última ejecución.
        className: status === 'skipped' ? 'opacity-40' : undefined,
        ariaLabel: `De «${from.data.label}»${output?.id ? `, salida «${output.label}»,` : ''} a «${to.data.label}»`,
        data: { label: output?.label, pointed },
    };
    drawn.set(edge, { key, edge: next });
    return next;
}

/** Lo que dice React Flow de una conexión, dicho como la guarda el flujo. */
export function toLink(
    connection: Connection,
    flow: FlowStoreApi,
    moved?: AppEdge
): Connection & Pick<AppEdge, 'data'> {
    const { nodes } = flow.getState();
    const { source, target } = connection;
    const start = parseHandle(connection.sourceHandle);
    const end = parseHandle(connection.targetHandle);
    const [from, to] = [source, target].map((id) => nodes.find((n) => n.id === id));

    // El extremo que no se movió conserva lo que tenía.
    const keptSource = moved?.source === source && moved.target !== target;
    const keptTarget = moved?.target === target && moved.source !== source;
    const fromSide = keptSource ? moved?.data?.fromSide : start.side;
    const toSide = keptTarget ? moved?.data?.toSide : end.side;
    // Elegir el lado que ya saldría solo no es elegir: así la línea se sigue adaptando al mover nodos.
    const direct = from && to && sidesOf({}, from, to);
    return {
        source,
        target,
        // Al cambiar de lado la línea sigue saliendo por la misma salida.
        sourceHandle: start.port ?? (moved?.source === source ? (moved.sourceHandle ?? null) : null),
        targetHandle: null,
        data: {
            fromSide: fromSide === direct?.from ? undefined : fromSide,
            toSide: toSide === direct?.to ? undefined : toSide,
        },
    };
}

/**
 * Las conexiones del flujo para `<ReactFlow>`: cómo se dibujan, se crean y se mueven. Soltar una
 * nueva en el lienzo vacío llama a `onDropOnPane`.
 */
export function useConnections(onDropOnPane: (state: FinalConnectionState) => void) {
    const flow = useFlowStoreApi();
    const specs = useNodeSpecs();
    const nodes = useFlowStore((s) => s.nodes);
    const edges = useFlowStore((s) => s.edges);
    /** La conexión a la que se le está moviendo un extremo. */
    const moving = useRef<AppEdge>(undefined);
    const problem = useRef<string>(undefined);
    const [pointed, setPointed] = useState<string>();

    // Una línea que se quita bajo el ratón no avisa de que el ratón salió: al deshacer volvería señalada.
    if (pointed && !edges.some((e) => e.id === pointed)) setPointed(undefined);

    const canvasEdges = useMemo(() => {
        const byId = new Map(nodes.map((n) => [n.id, n]));
        return edges.flatMap((edge) => {
            const [from, to] = [byId.get(edge.source), byId.get(edge.target)];
            return from && to ? [draw(edge, from, to, specs, edge.id === pointed)] : [];
        });
    }, [nodes, edges, specs, pointed]);

    const handlers = useMemo(() => {
        const storedEdge = (id: string) => flow.getState().edges.find((e) => e.id === id);
        const explain = (state: FinalConnectionState) => {
            // Volver al punto de partida es arrepentirse, no equivocarse.
            const cancelled = state.toNode?.id === state.fromNode?.id;
            if (state.toNode && !state.isValid && !cancelled && problem.current) toast.info(problem.current);
            problem.current = undefined;
        };

        return {
            // También cuenta estar sobre los botones de la línea. Arrastrando algo, no.
            onEdgeMouseEnter: (event, edge) => event.buttons === 0 && setPointed(edge.id),
            onEdgeMouseLeave: () => setPointed(undefined),
            onConnect: (connection) => flow.getState().onConnect(toLink(connection, flow)),
            onConnectEnd: (event, state) => {
                explain(state);
                const onPane = (event.target as Element).closest('.react-flow__viewport, .react-flow__pane');
                if (!state.toNode && !moving.current && onPane) onDropOnPane(state);
            },
            onReconnectStart: (_, edge) => {
                moving.current = storedEdge(edge.id);
            },
            onReconnect: (old, connection) => {
                const { edges, setEdges } = flow.getState();
                const link = toLink(connection, flow, storedEdge(old.id));
                setEdges(edges.map((e) => (e.id === old.id ? { ...e, ...link } : e)));
            },
            onReconnectEnd: (_event, _edge, _end, state) => {
                explain(state);
                moving.current = undefined;
            },
            isValidConnection: (connection) => {
                const { nodes, edges } = flow.getState();
                const link = toLink(connection as Connection, flow, moving.current);
                const from = nodes.find((n) => n.id === link.source);
                problem.current = connectionProblem(
                    link,
                    edges.filter((e) => e.id !== moving.current?.id),
                    nodes,
                    from ? nodeOutputs(specs, from) : []
                );
                return !problem.current;
            },
        } satisfies ReactFlowProps<AppNode, CanvasEdge>;
    }, [flow, specs, onDropOnPane]);

    return { edges: canvasEdges, ...handlers };
}
