import type { FlowInput, GlobalVariable } from '@flux/api';
import { reaches } from '../../core/connections';
import type { AppEdge, AppNode } from '../../core/flow-document';
import { bodyOf } from '../../core/loops';

/** Un nodo cuyo resultado se puede leer desde el que se edita. */
export interface ScopeNode {
    id: string;
    name: string;
    label: string;
    /** Su última salida, como la ve el que se edita; `undefined` si todavía no se sabe. */
    output: unknown;
    /** Por qué no se sabe, si no es porque falte probarlo. */
    pending?: string;
    /** Lo que tendrá seguro, para sugerirlo antes de saber cuánto vale. */
    fields?: { key: string; label: string }[];
}

/** Lo que una expresión puede leer desde un nodo. */
export interface ExpressionScope {
    nodes: ScopeNode[];
    variables: Pick<GlobalVariable, 'key' | 'value' | 'secret'>[];
    /** Los datos de entrada del flujo. */
    inputs: FlowInput[];
}

const pad = (n: number) => String(n).padStart(2, '0');
const date = (d: Date) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
const time = (d: Date) => `${pad(d.getHours())}:${pad(d.getMinutes())}`;

/** Relojes de Unicode: las doce horas en punto y, a continuación, las doce y media. */
const clock = (d: Date) => String.fromCodePoint((d.getMinutes() < 30 ? 0x1f550 : 0x1f55c) + ((d.getHours() + 11) % 12));

/**
 * Las mismas que `GLOBALS` en `engine/interpolate.rs`: las pruebas de los dos lados leen `globals.json`.
 * Los nombres de día y mes salen en inglés, igual que allí.
 */
export const GLOBALS: { key: string; label: string; value: (now: Date) => string }[] = [
    { key: 'date', label: 'Fecha de hoy', value: date },
    { key: 'time_24', label: 'Hora (24 h)', value: time },
    {
        key: 'time_pm',
        label: 'Hora (AM/PM)',
        value: (d) => `${pad(d.getHours() % 12 || 12)}:${pad(d.getMinutes())} ${d.getHours() < 12 ? 'AM' : 'PM'}`,
    },
    { key: 'timeEmoji', label: 'Emoji de reloj con la hora', value: clock },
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
        .map((n) => ({ id: n.id, name: n.data.name, label: n.data.label, ...resultFor(n, bodyOf(edges, n.id).has(id)) }));
}

const ROUND = [
    { key: 'item', label: 'El elemento de esta vuelta' },
    { key: 'number', label: 'Su número, desde 1' },
    { key: 'index', label: 'Su posición, desde 0' },
    { key: 'total', label: 'Cuántos hay' },
];
const ROUNDS = [
    { key: 'results', label: 'Lo que devolvió cada vuelta' },
    { key: 'errors', label: 'Las que fallaron' },
    { key: 'total', label: 'Cuántas vueltas' },
];

/** Como `LONG_VALUE` en `engine/context.rs`: la app recibe recortado un resultado enorme, y el flujo lo usa entero. */
const SHORTENED = /… \(recortado: \d+ caracteres en total\)$/;

/** El resultado de un nodo como lo leerá otro. `inside`: ese otro cuelga de su salida que se repite. */
function resultFor({ type, data }: AppNode, inside: boolean): Pick<ScopeNode, 'output' | 'pending' | 'fields'> {
    const long = typeof data.output === 'string' && SHORTENED.test(data.output);
    // Como `Toolbox::run` en `engine/tools.rs`: una herramienta lee lo que el agente le da, con los nombres que ella elige.
    if (type === 'agent' && inside) {
        return { output: undefined, pending: `Lo rellena «${data.label || data.name}» al usar esta herramienta` };
    }
    // Como `engine/repeat.rs`: en cada vuelta deja el elemento y, al terminar, los resultados.
    if (type === 'repeat') {
        const ended = isObject(data.output) && 'results' in data.output;
        const known = data.output !== undefined && !long && ended !== inside;
        return {
            output: known ? withError(data) : undefined,
            pending: inside ? undefined : 'Ejecuta el flujo para ver los resultados',
            fields: inside ? ROUND : ROUNDS,
        };
    }
    if (long) {
        return { output: undefined, pending: 'El resultado es muy largo para mostrarlo aquí. Al ejecutar se usa entero' };
    }
    return { output: withError(data) };
}

/** Como `run_node` en `engine/run.rs`: si el flujo sigue cuando el nodo falla, el motivo queda en `error`. */
function withError({ output, error, settings }: AppNode['data']): unknown {
    const goesOn = settings?.onError === 'continue' || settings?.onError === 'branch';
    if (!goesOn || (output === undefined && !error)) return output;
    if (error) return { ...(isObject(output) ? output : {}), error };
    return isObject(output) ? { ...output, error: null } : output;
}

const isObject = (value: unknown): value is Record<string, unknown> =>
    typeof value === 'object' && value !== null && !Array.isArray(value);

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
    // El motor busca por nombre y, si no, por id.
    const node = scope.nodes.find((n) => n.name === root) ?? scope.nodes.find((n) => n.id === root);
    if (root === 'global') {
        const global = GLOBALS.find((g) => g.key === path);
        if (!global) throw new Error(`'global.${path}' no existe`);
        return global.value(now);
    }
    if (root === 'vars' || root === 'custom') {
        const variable = scope.variables.find((v) => v.key === path);
        if (!variable) throw new Error(`No hay ninguna variable «${path}»`);
        return variable.secret ? '••••••' : variable.value;
    }
    if (root === 'input' && !node) {
        if (scope.inputs.some((i) => i.key === path)) throw new Pending(`Llega al ejecutar: el dato de entrada «${path}»`);
        throw new Error(`El flujo no tiene un dato de entrada llamado «${path}»`);
    }
    if (root === 'env') throw new Error('{{env.*}} ya no está disponible. Usa una variable (vars.*)');
    if (!node) throw new Error(`«${root}» no es un nodo conectado antes de este`);
    if (node.output === undefined) throw new Pending(node.pending ?? `Prueba «${node.label || node.name}» para ver el valor`);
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
    isObject(value) && Object.hasOwn(value, key) ? value[key] : undefined;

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
