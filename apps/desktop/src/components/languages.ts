import { foldService, LanguageDescription, LanguageSupport, StreamLanguage } from '@codemirror/language';
import { languages } from '@codemirror/language-data';

/** GraphQL no está entre los lenguajes de CodeMirror. Solo colorea, sangra y pliega: no comprueba la consulta. */
const graphql = StreamLanguage.define<{ depth: number; block: boolean; named: boolean }>({
    name: 'graphql',
    startState: () => ({ depth: 0, block: false, named: false }),
    token(stream, state) {
        if (state.block || stream.match('"""')) {
            state.block = !stream.match(/^.*?"""/);
            if (state.block) stream.skipToEnd();
            return 'string';
        }
        if (stream.eatSpace()) return null;
        if (stream.match(/^#.*/)) return 'comment';
        if (stream.match(/^"(?:\\.|[^"\\])*"?/)) return 'string';
        if (stream.match(/^\$\w+/)) return 'variableName.special';
        if (stream.match(/^@\w+/)) return 'attributeName';
        if (stream.match(/^-?\d+(?:\.\d+)?(?:[eE][+-]?\d+)?/)) return 'number';
        const word = stream.match(/^[A-Za-z_]\w*/) as RegExpMatchArray | null;
        if (!word) {
            const char = stream.next()!;
            if ('{(['.includes(char)) state.depth++;
            if ('})]'.includes(char)) state.depth--;
            state.named = false;
            return null;
        }
        if (state.named) {
            state.named = false;
            return 'variableName.function';
        }
        if (state.depth === 0 && /^(query|mutation|subscription|fragment)$/.test(word[0])) {
            state.named = true;
            return 'keyword';
        }
        if (word[0] === 'on' && /(^|\.\.\.\s*|\w\s+)$/.test(stream.string.slice(0, stream.start))) return 'keyword';
        if (/^(true|false|null)$/.test(word[0])) return 'atom';
        return /^[A-Z]/.test(word[0]) ? 'typeName' : 'propertyName';
    },
    indent: (state, after, { unit }) => Math.max(0, state.depth - (/^\s*[})\]]/.test(after) ? 1 : 0)) * unit,
    languageData: { commentTokens: { line: '#' }, indentOnInput: /^\s*[})\]]$/ },
});

/** Pliega desde una línea que acaba en `{` hasta la que cierra su sangría. */
const folding = foldService.of((state, start, end) => {
    if (!/[{([]\s*$/.test(state.sliceDoc(start, end))) return null;
    let depth = 0;
    for (let at = start; at < state.doc.length;) {
        const line = state.doc.lineAt(at);
        for (const char of line.text) depth += '{(['.includes(char) ? 1 : '})]'.includes(char) ? -1 : 0;
        if (depth <= 0) return line.from > end ? { from: end, to: line.from + line.text.search(/\S/) } : null;
        at = line.to + 1;
    }
    return null;
});

const ALL = [...languages, LanguageDescription.of({ name: 'GraphQL', support: new LanguageSupport(graphql, folding) })];

/** Un lenguaje por su nombre o alias. Se carga la primera vez que hace falta. */
export const loadLanguage = (name: string) => LanguageDescription.matchLanguageName(ALL, name)?.load();
