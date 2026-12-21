import { plain } from './plain';

/**
 * Filtro de las listas con buscador, para `Command`: tienen que estar todas las palabras. Primero lo que
 * empieza así, después lo que lo lleva en el título y al final lo que solo lo lleva por dentro.
 */
export function matches(_: string, search: string, [title = '', ...inside]: string[] = []) {
    const words = plain(search).split(/\s+/).filter(Boolean);
    const name = plain(title);
    if (words.every((word) => name.includes(word))) return name.startsWith(words[0] ?? '') ? 1 : 0.8;
    const all = `${name} ${plain(inside.join(' '))}`;
    if (!words.every((word) => all.includes(word))) return 0;
    return words.some((word) => name.startsWith(word)) ? 0.6 : 0.4;
}
