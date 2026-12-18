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
            problems.push(`«${key}» no es un campo de este nodo. Sus campos son: ${known.join(', ')}`);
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
            .map((f) => `Falta «${f.key}» (${f.label}): el nodo fallará sin él`),
        ...Object.keys(patch)
            .filter((key) => patch[key] !== null && !active.some((f) => f.key === key))
            .map((key) => `«${key}» no se usa con esta configuración: revisa de qué campos depende`),
        ...active
            .filter((f) => f.kind === 'secret' && written(f) && !isExpression(config[f.key]))
            .map((f) => `«${f.key}» es secreto: mejor guárdalo en Ajustes › Variables y usa {{vars.NOMBRE}}`),
    ];
    return { config, problems, notes };
}

const isEmpty = (value: unknown) => value == null || (typeof value === 'string' && !value.trim());

/** Una expresión `{{…}}` se resuelve al ejecutar: vale en cualquier campo. */
const isExpression = (value: unknown) => typeof value === 'string' && value.includes('{{');

function coerce(field: NodeField, raw: unknown): { value: unknown } | { problem: string } {
    const expected = (what: string) => ({ problem: `«${field.key}» debe ser ${what}` });
    switch (field.kind) {
        case 'hidden':
            return { problem: `«${field.key}» lo rellena Flux; no se puede cambiar` };
        case 'toggle':
            return typeof raw === 'boolean' || isExpression(raw) ? { value: raw } : expected('true o false');
        case 'number': {
            const value = typeof raw === 'string' && raw.trim() && !isExpression(raw) ? Number(raw) : raw;
            if (isExpression(value) || value === '') return { value };
            return typeof value === 'number' && Number.isFinite(value) && value >= field.min
                ? { value }
                : expected(`un número desde ${field.min}`);
        }
        case 'select': {
            const valid = field.options.map((o) => o.value);
            return typeof raw === 'string' && valid.includes(raw)
                ? { value: raw }
                : { problem: `«${field.key}» debe ser uno de: ${valid.join(', ')}` };
        }
        case 'keyValue': {
            const rows = toRows(raw);
            return rows ? { value: rows } : expected('una lista de {key, value}');
        }
        case 'json':
            if (typeof raw === 'string') return { value: raw };
            return typeof raw === 'object' ? { value: JSON.stringify(raw, null, 2) } : expected('un JSON');
        default:
            return typeof raw === 'string' || typeof raw === 'number' || typeof raw === 'boolean'
                ? { value: String(raw) }
                : expected('un texto');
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
