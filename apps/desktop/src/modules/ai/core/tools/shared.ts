import type { Edge } from '@xyflow/react';
import type { NodeSpec } from '@flux/api';
import type { AppNode } from '@/modules/flows/core/use-flow-store';
import { ToolError, type ToolContext } from './types';

/** Un nodo por su nombre (el de las expresiones) o, si no, por su id. */
export function findNode(ctx: ToolContext, ref: string): AppNode {
    const { nodes } = ctx.flow.getState();
    const node = nodes.find((n) => n.data.name === ref) ?? nodes.find((n) => n.id === ref);
    if (node) return node;
    const names = nodes.map((n) => n.data.name).join(', ') || 'ninguno';
    throw new ToolError(`No hay ningún nodo «${ref}». Los nodos son: ${names}`);
}

export function specOf(ctx: ToolContext, type: string | undefined): NodeSpec {
    const spec = ctx.specs.find((s) => s.type === type);
    if (spec) return spec;
    throw new ToolError(`No existe el tipo de nodo «${type}». Los tipos son: ${ctx.specs.map((s) => s.type).join(', ')}`);
}

/** El nodo como lo ve el modelo. Los secretos escritos a mano no salen. */
export function nodeView(node: AppNode, spec: NodeSpec | undefined) {
    const config = Object.fromEntries(
        Object.entries(node.data.config).map(([key, value]) => {
            const secret = spec?.fields.some((f) => f.key === key && f.kind === 'secret');
            return [key, secret && value && !String(value).includes('{{') ? '••••' : value];
        })
    );
    const { status, error } = node.data;
    return {
        name: node.data.name,
        type: node.type,
        label: node.data.label,
        config,
        ...(Object.keys(node.data.settings ?? {}).length > 0 && { settings: node.data.settings }),
        ...(status && { status }),
        ...(error && { error }),
    };
}

export function connectionView(edge: Edge, nodes: AppNode[]) {
    const name = (id: string) => nodes.find((n) => n.id === id)?.data.name ?? id;
    return { from: name(edge.source), to: name(edge.target), ...(edge.sourceHandle && { port: edge.sourceHandle }) };
}

/** Lo que es muy largo se recorta: el modelo no necesita todo para entenderlo. */
export function brief(value: unknown, max = 4000): unknown {
    const text = JSON.stringify(value);
    if (text === undefined || text.length <= max) return value;
    return `${text.slice(0, max)}… (recortado: tenía ${text.length} caracteres)`;
}

/** Un valor tal como se enseña en una línea del chat. */
export function shown(value: unknown): string {
    if (value === undefined || value === null || value === '') return '—';
    const text = typeof value === 'string' ? value : JSON.stringify(value);
    return text.length > 80 ? `${text.slice(0, 80)}…` : text;
}

/** Señala el nodo en el lienzo. Uno nuevo sigue siendo nuevo aunque luego cambie. */
export function markNode(ctx: ToolContext, id: string, mark: 'new' | 'changed') {
    const { nodes } = ctx.flow.getState();
    ctx.flow.setState({
        nodes: nodes.map((n) => (n.id === id && n.data.ai !== 'new' ? { ...n, data: { ...n.data, ai: mark } } : n)),
    });
}
