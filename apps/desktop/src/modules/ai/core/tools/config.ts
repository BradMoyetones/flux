import type { KeyValueRow, NodeField } from '@flux/api';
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
            return typeof raw === 'string' && valid.includes(raw)
                ? { value: raw }
                : { problem: `"${field.key}" must be one of: ${valid.join(', ')}` };
        }
        case 'keyValue': {
            const rows = toRows(raw);
            return rows ? { value: rows } : expected('a list of {key, value}');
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

/** Acepta filas `{key, value}` o un objeto `{clave: valor}`. */
function toRows(raw: unknown): KeyValueRow[] | undefined {
    const entries: { key?: unknown; value?: unknown; enabled?: unknown; file?: unknown }[] | undefined = Array.isArray(raw)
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
    }));
}
