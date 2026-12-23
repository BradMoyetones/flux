import type { CaseRow, KeyValueRow, NodeField, ShapeRow } from '@flux/api';
import { toInputKey } from '@/modules/flows/core/inputs';
import { freeCaseId } from '@/modules/flows/core/outputs';
import { activeFields, fieldValue } from '@/modules/flows/plugins/specs';

/**
 * Lo que la IA escribe en un nodo se comprueba contra su descripción (`NodeSpec`), igual que
 * lo haría el formulario: así no puede inventar campos ni opciones.
 */

type Config = Record<string, unknown>;

export interface ConfigChange {
    /** La configuración resultante. Sin cambios si hay `problems`. */
    config: Config;
    /** Lo que no vale: si hay alguno no se cambia nada. */
    problems: string[];
    /** Vale, pero conviene saberlo: campos que faltan o que no se usan. */
    notes: string[];
}

/** Aplica `patch` sobre `current`. `null` devuelve un campo a su valor inicial. */
export function applyConfig(fields: NodeField[], current: Config, patch: Record<string, unknown>): ConfigChange {
    const config = { ...current };
    const problems: string[] = [];
    for (const [key, raw] of Object.entries(patch)) {
        const field = fields.find((f) => f.key === key);
        if (!field) {
            const known = fields.filter((f) => f.kind !== 'hidden').map((f) => f.key);
            problems.push(`"${key}" is not a field of this node. Its fields are: ${known.join(', ')}`);
            continue;
        }
        if (raw === null) {
            delete config[key];
            continue;
        }
        const result = coerce(field, raw);
        if ('problem' in result) problems.push(result.problem);
        else config[key] = result.value;
    }
    if (problems.length) return { config: current, problems, notes: [] };

    const active = activeFields(fields, config);
    const written = (field: NodeField) => patch[field.key] != null;
    const notes = [
        ...active
            .filter((f) => f.required && isEmpty(fieldValue(fields, f.key, config)))
            .map((f) => `Missing "${f.key}" (${f.label}): the node will fail without it`),
        ...Object.keys(patch)
            .filter((key) => patch[key] !== null && !active.some((f) => f.key === key))
            .map((key) => `"${key}" is not used with this config: check which fields it depends on`),
        ...active
            .filter((f) => f.kind === 'secret' && written(f) && !isExpression(config[f.key]))
            .map((f) => `"${f.key}" is secret: better store it in Settings › Variables and use {{vars.NAME}}`),
    ];
    return { config, problems, notes };
}

const isEmpty = (value: unknown) => value == null || (typeof value === 'string' && !value.trim());

/** Una expresión `{{…}}` se resuelve al ejecutar: vale en cualquier campo. */
const isExpression = (value: unknown) => typeof value === 'string' && value.includes('{{');

function coerce(field: NodeField, raw: unknown): { value: unknown } | { problem: string } {
    const expected = (what: string) => ({ problem: `"${field.key}" must be ${what}` });
    switch (field.kind) {
        case 'hidden':
            return { problem: `"${field.key}" is set by Flux; it cannot be changed` };
        case 'toggle':
            return typeof raw === 'boolean' || isExpression(raw) ? { value: raw } : expected('true or false');
        case 'number': {
            const value = typeof raw === 'string' && raw.trim() && !isExpression(raw) ? Number(raw) : raw;
            if (isExpression(value) || value === '') return { value };
            return typeof value === 'number' && Number.isFinite(value) && value >= field.min
                ? { value }
                : expected(`a number from ${field.min}`);
        }
        case 'select': {
            const valid = field.options.map((o) => o.value);
            return typeof raw === 'string' && (valid.includes(raw) || (field.open && raw.trim()))
                ? { value: raw }
                : { problem: `"${field.key}" must be one of: ${valid.join(', ')}` };
        }
        case 'keyValue':
        case 'workflowInputs': {
            const rows = toRows(raw);
            return rows ? { value: rows } : expected('a list of {key, value}');
        }
        case 'cases': {
            const rows = toCases(raw);
            return rows ? { value: rows } : expected('a list of {id, value}; the ids are numbers and do not repeat');
        }
        case 'shape': {
            const rows = toShape(raw);
            return rows ? { value: rows } : expected('a list of {key, type, help}; type is text, number, toggle or list, and the keys do not repeat');
        }
        case 'json':
            if (typeof raw === 'string') return { value: raw };
            return typeof raw === 'object' ? { value: JSON.stringify(raw, null, 2) } : expected('JSON');
        default:
            return typeof raw === 'string' || typeof raw === 'number' || typeof raw === 'boolean'
                ? { value: String(raw) }
                : expected('text');
    }
}

/** Acepta filas `{id, value}` o solo los valores. A la que no trae id se le da uno libre. */
function toCases(raw: unknown): CaseRow[] | undefined {
    if (!Array.isArray(raw)) return undefined;
    const given = raw.map((row) => (row && typeof row === 'object' ? row : { value: row }) as { id?: unknown; value?: unknown });
    const ids = given.flatMap(({ id }) => (id == null ? [] : [String(id)]));
    // Solo números: otro id podría ser el de «Otro» o el de «Si falla».
    if (new Set(ids).size !== ids.length || !ids.every((id) => /^\d+$/.test(id))) return undefined;
    const taken: CaseRow[] = ids.map((id) => ({ id, value: '' }));
    return given.map(({ id, value }) => {
        const row = { id: id == null ? freeCaseId(taken) : String(id), value: String(value ?? '') };
        taken.push(row);
        return row;
    });
}

const SHAPE_TYPES: ShapeRow['type'][] = ['text', 'number', 'toggle', 'list'];

function toShape(raw: unknown): ShapeRow[] | undefined {
    if (!Array.isArray(raw)) return undefined;
    const rows = raw.map((row: Partial<ShapeRow> | null) => ({
        key: toInputKey(String(row?.key ?? '')),
        type: row?.type ?? 'text',
        help: String(row?.help ?? ''),
    }));
    const valid = rows.every((row) => row.key && SHAPE_TYPES.includes(row.type));
    return valid && new Set(rows.map((row) => row.key)).size === rows.length ? rows : undefined;
}

/** Acepta filas `{key, value}` o un objeto `{clave: valor}`. */
function toRows(raw: unknown): KeyValueRow[] | undefined {
    const entries: { key?: unknown; value?: unknown; enabled?: unknown; file?: unknown; description?: unknown }[] | undefined = Array.isArray(raw)
        ? raw
        : raw && typeof raw === 'object'
          ? Object.entries(raw).map(([key, value]) => ({ key, value }))
          : undefined;
    if (!entries?.every((row) => row && typeof row === 'object' && typeof row.key === 'string')) return undefined;
    return entries.map((row) => ({
        key: row.key as string,
        value: typeof row.value === 'string' ? row.value : JSON.stringify(row.value ?? ''),
        enabled: row.enabled !== false,
        ...(row.file === true && { file: true }),
        ...(typeof row.description === 'string' && row.description && { description: row.description }),
    }));
}
