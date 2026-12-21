import type { GlobalVariable } from '@flux/api';
import { reaches } from '../../core/connections';
import type { AppEdge, AppNode } from '../../core/flow-document';

/** Un nodo cuyo resultado se puede leer desde el que se edita. */
export interface ScopeNode {
    name: string;
    label: string;
    /** Su última salida; `undefined` si todavía no se ha ejecutado. */
    output: unknown;
}

/** Lo que una expresión puede leer desde un nodo. */
export interface ExpressionScope {
    nodes: ScopeNode[];
    variables: Pick<GlobalVariable, 'key' | 'value' | 'secret'>[];
}

const pad = (n: number) => String(n).padStart(2, '0');
const date = (d: Date) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
const time = (d: Date) => `${pad(d.getHours())}:${pad(d.getMinutes())}`;

/** Como `resolve_global` en `engine/interpolate.rs`. Los nombres de día y mes salen en inglés, igual que allí. */
export const GLOBALS: { key: string; label: string; value: (now: Date) => string }[] = [
    { key: 'date', label: 'Fecha de hoy', value: date },
    { key: 'time_24', label: 'Hora (24 h)', value: time },
    {
        key: 'time_pm',
        label: 'Hora (AM/PM)',
        value: (d) => `${pad(d.getHours() % 12 || 12)}:${pad(d.getMinutes())} ${d.getHours() < 12 ? 'AM' : 'PM'}`,
    },
    { key: 'datetime', label: 'Fecha y hora', value: (d) => `${date(d)} ${time(d)}:${pad(d.getSeconds())}` },
    { key: 'timestamp', label: 'Segundos desde 1970', value: (d) => String(Math.floor(d.getTime() / 1000)) },
    { key: 'day_name', label: 'Día de la semana', value: (d) => d.toLocaleString('en-US', { weekday: 'long' }) },
    { key: 'month_name', label: 'Mes', value: (d) => d.toLocaleString('en-US', { month: 'long' }) },
    { key: 'year', label: 'Año', value: (d) => String(d.getFullYear()) },
];

/** Los nodos de los que sale un camino hasta `id`: solo esos tienen resultado cuando él corre. */
export function upstreamNodes(nodes: AppNode[], edges: AppEdge[], id: string): ScopeNode[] {
    return nodes
        .filter((n) => n.id !== id && reaches(edges, n.id, id))
        .map((n) => ({ name: n.data.name, label: n.data.label, output: n.data.output }));
}

/** `{{ algo }}`, igual que la expresión regular de `interpolate.rs`. */
export const EXPRESSION = /\{\{\s*(.+?)\s*\}\}/g;

/** El valor de un texto con expresiones, o por qué todavía no se puede saber. */
export type Preview =
    | { kind: 'value'; text: string }
    /** Falta ejecutar un nodo anterior para conocer el valor: no es un error. */
    | { kind: 'pending'; text: string }
    | { kind: 'error'; text: string };

class Pending {
    constructor(readonly text: string) {}
}

/** Lo que valdrá `template` con los resultados conocidos. `null` si no tiene expresiones. */
export function preview(template: string, scope: ExpressionScope, now = new Date()): Preview | null {
    const matches = [...template.matchAll(EXPRESSION)];
    if (!matches.length) return null;
    try {
        // Como `render`: si todo el texto es una expresión, conserva su tipo.
        if (matches.length === 1 && matches[0][0].length === template.length) {
            const value = resolve(matches[0][1], scope, now);
            return { kind: 'value', text: typeof value === 'string' ? value : JSON.stringify(value, null, 2) };
        }
        return {
            kind: 'value',
            text: template.replace(EXPRESSION, (_, expression: string) => toText(resolve(expression, scope, now))),
        };
    } catch (e) {
        if (e instanceof Pending) return { kind: 'pending', text: e.text };
        return { kind: 'error', text: e instanceof Error ? e.message : String(e) };
    }
}

/** Como `to_text` en `interpolate.rs`. */
export function toText(value: unknown): string {
    if (typeof value === 'string') return value;
    if (value === null || value === undefined) return '';
    return JSON.stringify(value);
}

function resolve(expression: string, scope: ExpressionScope, now: Date): unknown {
    const dot = expression.indexOf('.');
    const root = dot < 0 ? expression : expression.slice(0, dot);
    const path = dot < 0 ? '' : expression.slice(dot + 1);
    const node = scope.nodes.find((n) => n.name === root);
    if (root === 'global' && !node) {
        const global = GLOBALS.find((g) => g.key === path);
        if (!global) throw new Error(`'global.${path}' no existe`);
        return global.value(now);
    }
    if ((root === 'vars' || root === 'custom') && !node) {
        const variable = scope.variables.find((v) => v.key === path);
        if (!variable) throw new Error(`No hay ninguna variable «${path}»`);
        return variable.secret ? '••••••' : variable.value;
    }
    if (root === 'input' && !node) throw new Pending(`Llega al ejecutar: el dato de entrada «${path}»`);
    if (root === 'env') throw new Error('{{env.*}} ya no está disponible. Usa una variable (vars.*)');
    if (!node) throw new Error(`«${root}» no es un nodo conectado antes de este`);
    if (node.output === undefined) throw new Pending(`Prueba «${node.label || node.name}» para ver el valor`);
    // Valen tanto nodo.data.ruta como nodo.ruta.
    const inner = path === 'data' ? '' : path.startsWith('data.') ? path.slice(5) : path;
    return navigate(root, node.output, inner);
}

/** El dato que hay en `path` ("items.0.name"). Mismos mensajes que `navigate` en `interpolate.rs`. */
export function navigate(node: string, value: unknown, path: string): unknown {
    let current = value;
    let walked = node;
    for (const key of path.split('.').filter(Boolean)) {
        const next = Array.isArray(current) && /^\d+$/.test(key) ? current[Number(key)] : childOf(current, key);
        if (next === undefined) throw new Error(`«${walked}» no tiene «${key}». ${whatIsThere(current, key)}`);
        current = next;
        walked = `${walked}.${key}`;
    }
    return current;
}

const childOf = (value: unknown, key: string) =>
    value && typeof value === 'object' && !Array.isArray(value) && Object.hasOwn(value, key)
        ? (value as Record<string, unknown>)[key]
        : undefined;

function whatIsThere(value: unknown, missing: string): string {
    const SHOWN = 12;
    if (Array.isArray(value)) {
        return value.length
            ? `Es una lista de ${value.length}: se elige uno por su posición, desde 0`
            : 'Es una lista vacía';
    }
    if (value === null) return 'No trajo ningún dato';
    if (typeof value !== 'object') return 'Es un solo valor, sin datos dentro';
    const entries = Object.entries(value);
    if (!entries.length) return 'Está vacío';
    const parent = entries.find(([, inner]) => childOf(inner, missing) !== undefined)?.[0];
    if (parent) return `Está en «${parent}.${missing}»`;
    const keys = entries.slice(0, SHOWN).map(([k]) => k);
    return `Tiene: ${keys.join(', ')}${entries.length > SHOWN ? '…' : ''}`;
}

/** Las claves que se pueden pedir dentro de un valor. De una lista, las primeras posiciones. */
export function childrenOf(value: unknown): { key: string; value: unknown }[] {
    if (Array.isArray(value)) return value.slice(0, 50).map((item, i) => ({ key: String(i), value: item }));
    if (value && typeof value === 'object') return Object.entries(value).map(([key, inner]) => ({ key, value: inner }));
    return [];
}

/** Un valor en una línea: el texto, el número o qué contiene. */
export function describe(value: unknown): string {
    if (Array.isArray(value)) return `lista de ${value.length}`;
    if (value === null) return 'vacío';
    if (typeof value === 'object') return `${Object.keys(value).length} campos`;
    const text = toText(value);
    return text.length > 60 ? `${text.slice(0, 60)}…` : text;
}
