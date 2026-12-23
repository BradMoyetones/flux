export interface Operation {
    kind: 'query' | 'mutation' | 'subscription';
    /** Vacío si no tiene. */
    name: string;
}

const SKIPPED = /"""[\s\S]*?"""|"(?:\\.|[^"\\\n])*"|#.*/g;
const PIECES = /[{([]|[})\]]|\bfragment\s+\w+|\b(query|mutation|subscription)\b\s*(\w*)/g;

/** Las operaciones de una consulta. La misma lectura que `operations` en `plugins/http/graphql.rs`. */
export function operationsOf(text: string): Operation[] {
    let depth = 0;
    const found: Operation[] = [];
    for (const [piece, kind, name] of text.replace(SKIPPED, ' ').matchAll(PIECES)) {
        if ('{(['.includes(piece)) depth++;
        else if ('})]'.includes(piece)) depth--;
        else if (kind && depth === 0) found.push({ kind: kind as Operation['kind'], name });
    }
    return found;
}

/** Al cambiarle el nombre a la operación elegida en el propio texto, sigue siendo la elegida. */
export function followOperation(before: string, after: string, chosen: string): string {
    const [old, now] = [operationsOf(before), operationsOf(after)];
    const at = old.findIndex((o) => o.name === chosen);
    return at >= 0 && old.length === now.length && !now.some((o) => o.name === chosen) ? now[at].name : chosen;
}
