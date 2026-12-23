import type { KeyValueRow } from '@flux/api';

/** Una fila que se envía: encendida y con nombre. */
export const isUsed = (row: KeyValueRow) => row.enabled !== false && !!row.key.trim();

const line = (row: KeyValueRow) => `${row.enabled === false ? '// ' : ''}${row.key}: ${row.value ?? ''}`;

/** Un salto de línea dentro de una fila partiría el texto en dos. */
export const fitsInLines = (rows: KeyValueRow[]) => !rows.some((row) => /[\r\n]/.test(`${row.key}${row.value ?? ''}`));

/** Las filas como texto: una por línea, `clave: valor`, y con `//` delante las apagadas. */
export const toLines = (rows: KeyValueRow[]) => rows.map(line).join('\n');

/** El camino de vuelta. Lo que el texto no enseña (la descripción, si es un archivo) se conserva por su clave. */
export function fromLines(text: string, before: KeyValueRow[]): KeyValueRow[] {
    const left = [...before];
    const take = (same: (row: KeyValueRow) => boolean) => {
        const index = left.findIndex(same);
        return index < 0 ? undefined : left.splice(index, 1)[0];
    };
    return text
        .split(/\r?\n/)
        .filter((written) => written.trim())
        .map((written) => {
            const same = take((row) => line(row) === written);
            if (same) return same;
            const enabled = !/^\s*\/\//.test(written);
            const content = written.replace(/^\s*\/\/\s*/, '');
            const cut = content.indexOf(':');
            const key = (cut < 0 ? content : content.slice(0, cut)).trim();
            const value = cut < 0 ? '' : content.slice(cut + 1).trim();
            return { ...take((row) => row.key === key), key, value, enabled };
        });
}
