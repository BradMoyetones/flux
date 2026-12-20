import type { NodeSpec } from '@flux/api';
import type { AppNode } from './flow-document';
import { nextTo } from './layout';
import type { FlowStoreApi } from './use-flow-store';

/** Como sus nombres en `models/workflow.rs`. */
export const SCHEDULE = 'schedule';
export const FOLDER = 'folder';
export const MESSAGE = 'whatsapp_message';
export const MANUAL = 'manual';
export const WEBHOOK = 'webhook';
/** Los de `plugins/google/triggers`. */
const GOOGLE = ['gmail_message', 'google_calendar_event', 'google_sheets_row', 'google_drive_file'];

/** Los disparadores que no esperan a nadie. Al guardar un flujo que los tiene, se activa. */
export const AUTOMATIC = [SCHEDULE, FOLDER, MESSAGE, WEBHOOK, ...GOOGLE];
export const isAutomatic = ({ type }: { type?: string }) => AUTOMATIC.includes(type!);
export const runsAlone = (nodes: { type?: string }[]) => nodes.some(isAutomatic);

/** Los nodos por los que puede empezar el flujo. */
export const triggersOf = (nodes: AppNode[], specs: NodeSpec[]) =>
    nodes.filter((n) => specs.find((s) => s.type === n.type)?.trigger);

/** Por dónde empieza «Ejecutar»: el disparador elegido, el manual o el primero. Sin ninguno, el flujo entero. */
export function startOf(nodes: AppNode[], specs: NodeSpec[]): AppNode | undefined {
    const triggers = triggersOf(nodes, specs);
    return triggers.find((n) => n.selected) ?? triggers.find((n) => n.type === MANUAL) ?? triggers[0];
}

/**
 * Une el primer disparador de un flujo con los nodos por los que ya empezaba: sin eso dejarían de
 * ejecutarse. Con `place` lo pone delante de ellos, o debajo de los demás disparadores si no es el
 * primero. Devuelve los nodos que conectó.
 */
export function leadWith(flow: FlowStoreApi, specs: NodeSpec[], id: string, place: boolean): AppNode[] {
    const { nodes, edges, setNodes, onConnect } = flow.getState();
    const others = nodes.filter((n) => n.id !== id);
    const last = triggersOf(others, specs).at(-1);
    const first = last ? [] : others.filter((n) => !edges.some((e) => e.target === n.id));
    for (const node of first) onConnect({ source: id, target: node.id, sourceHandle: null, targetHandle: null });

    if (place && (last || first.length)) {
        const front = {
            x: Math.min(...first.map((n) => n.position.x)),
            y: Math.round(first.reduce((sum, n) => sum + n.position.y, 0) / first.length),
        };
        const position = last ? nextTo(others, last.position, 'bottom') : nextTo(others, front, 'left');
        setNodes(nodes.map((n) => (n.id === id ? { ...n, position } : n)));
    }
    return first;
}
