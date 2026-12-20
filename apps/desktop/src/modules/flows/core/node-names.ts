import type { AppNode } from './flow-document';

/** Prefijos que las expresiones ya usan para otra cosa: `{{global.date}}`. */
const RESERVED = ['global', 'vars', 'custom', 'env', 'input'];

export function uniqueNodeName(type: string, nodes: AppNode[]): string {
    const used = new Set(nodes.map((n) => n.data.name));
    let n = 1;
    while (used.has(`${type}_${n}`)) n += 1;
    return `${type}_${n}`;
}

/** Por qué no vale ese nombre, o `undefined` si vale. */
export function nodeNameError(name: string, nodeId: string, nodes: AppNode[]): string | undefined {
    if (!name) return 'El nombre no puede quedar vacío';
    if (RESERVED.includes(name)) return `"${name}" está reservado`;
    if (nodes.some((n) => n.id !== nodeId && n.data.name === name)) return `Ya hay otro nodo llamado "${name}"`;
    return undefined;
}

/** Cambia `{{antes.dato}}` por `{{ahora.dato}}` en todos los textos de `value`. */
export function renameReferences<T>(value: T, from: string, to: string): T {
    const name = from.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    const reference = new RegExp(`(\\{\\{\\s*)${name}(?=[.\\s}])`, 'g');
    const visit = (v: unknown): unknown => {
        if (typeof v === 'string') return v.replace(reference, (_, open: string) => open + to);
        if (Array.isArray(v)) return v.map(visit);
        if (v && typeof v === 'object') return Object.fromEntries(Object.entries(v).map(([k, x]) => [k, visit(x)]));
        return v;
    };
    return visit(value) as T;
}
