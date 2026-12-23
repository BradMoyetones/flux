import beautify from 'js-beautify';

/** JSON escrito a mano, con `{{ }}` dentro o fuera de las comillas: con ellas no es JSON hasta que se resuelven. */

const STRING_OR_EXPRESSION = /"(?:\\.|\{\{[\s\S]*?\}\}|[^"\\])*"|\{\{[\s\S]*?\}\}/g;
const EXPRESSION = /\{\{[\s\S]*?\}\}/g;

/** Cambia cada `{{ }}` por una marca que sí es JSON. `restore` la deshace. */
function mark(text: string) {
    const found: string[] = [];
    const keep = (expression: string) => `\uE000${found.push(expression) - 1}\uE001`;
    const marked = text.replace(STRING_OR_EXPRESSION, (piece) =>
        piece.startsWith('"') ? piece.replace(EXPRESSION, keep) : `"\uE002${keep(piece)}"`
    );
    const restore = (changed: string) =>
        changed.replace(
            /"\uE002\uE000(\d+)\uE001"|\uE000(\d+)\uE001/g,
            (_, alone, inside) => found[Number(alone ?? inside)]
        );
    return { marked, restore };
}

export function isJsonText(text: string): boolean {
    try {
        JSON.parse(mark(text).marked);
        return true;
    } catch {
        return false;
    }
}

/** Bien sangrado, o `null` si tiene un error. Solo mueve espacios: pasarlo por `JSON.parse` cambiaría los números largos. */
export function formatJsonText(text: string): string | null {
    if (!isJsonText(text)) return null;
    const { marked, restore } = mark(text);
    return restore(beautify.js(marked, { indent_size: 2, preserve_newlines: false }));
}
