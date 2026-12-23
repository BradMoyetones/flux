import type { KeyValueRow } from '@flux/api';
import { isUsed } from './rows';

/**
 * La dirección y la tabla de parámetros son lo mismo visto de dos formas. Se guarda la dirección sin sus
 * parámetros `clave=valor` y ellos en la tabla; lo que no tiene esa forma (`?wsdl`) se queda en la dirección.
 */

const EXPRESSION = /(\{\{[\s\S]*?\}\})/;

/** Cambia lo que no son `{{ }}`. */
const outside = (text: string, change: (part: string) => string) =>
    text
        .split(EXPRESSION)
        .map((part, i) => (i % 2 ? part : change(part)))
        .join('');

/** El texto con las `{{ }}` tapadas, del mismo largo: para buscar signos que no estén dentro de una. */
const covered = (text: string) => text.replace(new RegExp(EXPRESSION, 'g'), (found) => '_'.repeat(found.length));

function cutAt(text: string, mark: string): [string, string | null] {
    const at = covered(text).indexOf(mark);
    return at < 0 ? [text, null] : [text.slice(0, at), text.slice(at + 1)];
}

function decode(text: string) {
    return outside(text, (part) =>
        part.replace(/\+/g, ' ').replace(/(?:%[0-9a-f]{2})+/gi, (codes) => {
            try {
                return decodeURIComponent(codes);
            } catch {
                return codes;
            }
        })
    );
}

/** Solo lo que rompería la dirección: el resto se lee mejor sin codificar. */
const write = (text: string, marks: RegExp) => outside(text, (part) => part.replace(marks, encodeURIComponent));

/** La dirección entera, como se enseña. `encode`: los valores se codifican al enviarlos. */
export function joinUrl(url: string, rows: KeyValueRow[], encode: boolean): string {
    const query = rows
        .filter(isUsed)
        .map(({ key, value }) =>
            encode ? `${write(key, /[%&#+=]/g)}=${write(String(value ?? ''), /[%&#+]/g)}` : `${key}=${value ?? ''}`
        )
        .join('&');
    if (!query) return url;
    const [address, hash] = cutAt(url, '#');
    const [, before] = cutAt(address, '?');
    const mark = before === null ? '?' : before && !before.endsWith('&') ? '&' : '';
    return address + mark + query + (hash === null ? '' : `#${hash}`);
}

/** El camino de vuelta. Las filas apagadas y las descripciones de `before` se conservan. */
export function splitUrl(
    text: string,
    before: KeyValueRow[],
    encode: boolean
): { url: string; queryParams: KeyValueRow[] } {
    const off = before.filter((row) => !isUsed(row));
    const on = before.filter(isUsed);
    const [address, hash] = cutAt(text, '#');
    const [path, query] = cutAt(address, '?');
    if (query === null) return { url: text, queryParams: off };

    const read = encode ? decode : (part: string) => part;
    const [bare, rows]: [string[], KeyValueRow[]] = [[], []];
    for (let rest: string | null = query; rest !== null;) {
        const [part, next]: [string, string | null] = cutAt(rest, '&');
        rest = next;
        const [name, value] = cutAt(part, '=');
        if (value === null || !name.trim()) {
            if (part) bare.push(part);
            continue;
        }
        const key = read(name);
        const known = on.findIndex((row) => row.key === key);
        const old = known < 0 ? undefined : on.splice(known, 1)[0];
        rows.push({ ...old, key, value: read(value), enabled: true });
    }
    const url = path + (bare.length ? `?${bare.join('&')}` : '') + (hash === null ? '' : `#${hash}`);
    return { url, queryParams: [...rows, ...off] };
}
