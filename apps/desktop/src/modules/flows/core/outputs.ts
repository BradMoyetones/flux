import type { CaseRow, NodeSpec } from '@flux/api';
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

/** Las salidas que da un campo `cases`. Un caso sin rellenar se reconoce por su número. */
function casesOf(spec: NodeSpec | undefined, config: AppNodeData['config'] | undefined): Output[] {
    const rows: unknown = spec?.outputsFrom && config?.[spec.outputsFrom];
    if (!Array.isArray(rows)) return [];
    return (rows as CaseRow[]).map(({ id, value }, i) => ({ id, label: value.trim() || `Caso ${i + 1}` }));
}

/** El id de un caso nuevo: el siguiente al mayor, para que no herede lo que colgaba de otro. */
export const freeCaseId = (rows: CaseRow[]) => String(Math.max(0, ...rows.map((r) => Number(r.id) || 0)) + 1);

/** Por dónde se puede salir de un nodo: sus casos, las salidas de su tipo y, si así se ajustó, «Si falla». */
export function outputsOf(spec: NodeSpec | undefined, data?: Partial<Pick<AppNodeData, 'config' | 'settings'>>): Output[] {
    const named: Output[] = [...casesOf(spec, data?.config), ...(spec?.outputs ?? [])];
    const outputs = named.length ? named : [ONLY];
    return data?.settings?.onError === 'branch' ? [...outputs, ON_FAILURE] : outputs;
}

/** Las de un nodo del lienzo. */
export const nodeOutputs = (specs: NodeSpec[], node: Pick<AppNode, 'type' | 'data'>) =>
    outputsOf(
        specs.find((s) => s.type === node.type),
        node.data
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
