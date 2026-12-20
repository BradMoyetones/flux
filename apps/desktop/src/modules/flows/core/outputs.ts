import type { NodeSpec } from '@flux/api';
import type { AppEdge, AppNode, AppNodeData } from './flow-document';
import type { FlowStoreApi } from './use-flow-store';

/** Una salida de un nodo. La de los nodos que no eligen camino no tiene nombre: `id` es `null`. */
export interface Output {
    id: string | null;
    label: string;
}

/** Como `ON_FAILURE` en `engine/spec.rs`. */
const ON_FAILURE: Output = { id: 'error', label: 'Si falla' };
const ONLY: Output = { id: null, label: '' };

/** Por dónde se puede salir de un nodo: las salidas de su tipo y, si así se ajustó, «Si falla». */
export function outputsOf(spec: NodeSpec | undefined, settings?: AppNodeData['settings']): Output[] {
    const outputs: Output[] = spec?.outputs.length ? spec.outputs : [ONLY];
    return settings?.onError === 'branch' ? [...outputs, ON_FAILURE] : outputs;
}

/** Las de un nodo del lienzo. */
export const nodeOutputs = (specs: NodeSpec[], node: Pick<AppNode, 'type' | 'data'>) =>
    outputsOf(
        specs.find((s) => s.type === node.type),
        node.data.settings
    );

/** Cambia un nodo. Si así pierde una salida, se van las conexiones que salían por ella. */
export function configureNode(flow: FlowStoreApi, specs: NodeSpec[], id: string, data: Partial<AppNodeData>) {
    const { nodes, edges, updateNode, setEdges, beginStep } = flow.getState();
    const node = nodes.find((n) => n.id === id);
    if (!node) return;
    const ids = (data: AppNodeData) => nodeOutputs(specs, { type: node.type, data }).map((o) => o.id);
    const after = ids({ ...node.data, ...data });
    const lost = ids(node.data).filter((output) => !after.includes(output));
    const kept = edges.filter((e: AppEdge) => e.source !== id || !lost.includes(e.sourceHandle ?? null));
    if (kept.length === edges.length) return updateNode(id, data);

    const endStep = beginStep();
    updateNode(id, data);
    setEdges(kept);
    endStep();
}
