import {
    autocompletion,
    closeBrackets,
    startCompletion,
    type Completion,
    type CompletionContext,
    type CompletionResult,
} from '@codemirror/autocomplete';
import { EditorState, Prec } from '@codemirror/state';
import {
    Decoration,
    EditorView,
    keymap,
    MatchDecorator,
    ViewPlugin,
    type DecorationSet,
    type ViewUpdate,
} from '@codemirror/view';
import { childrenOf, describe, GLOBALS, navigate, type ExpressionScope } from './scope';

const marks = new MatchDecorator({
    regexp: /\{\{.*?\}\}/g,
    decoration: Decoration.mark({ class: 'cm-expression' }),
});

/** Pinta cada `{{ … }}` para que se distinga del texto fijo. */
export const expressionMarks = ViewPlugin.fromClass(
    class {
        decorations: DecorationSet;
        constructor(view: EditorView) {
            this.decorations = marks.createDeco(view);
        }
        update(update: ViewUpdate) {
            this.decorations = marks.updateDeco(update, this.decorations);
        }
    },
    { decorations: (plugin) => plugin.decorations }
);

/** Lo escrito desde el último `{{` sin cerrar hasta el cursor, si el cursor está dentro de una expresión. */
export function openExpression(before: string): string | null {
    const open = before.lastIndexOf('{{');
    if (open < 0 || before.includes('}}', open)) return null;
    const match = /^\s*([\w.]*)$/.exec(before.slice(open + 2));
    return match ? match[1] : null;
}

/** Lo que puede seguir a `parent` (`""` es la raíz: nodos, `input`, `vars` y `global`). */
export function suggestions(
    parent: string[],
    scope: ExpressionScope
): { key: string; detail: string; inner: boolean }[] {
    if (!parent.length) {
        return [
            ...scope.nodes.map((n) => ({ key: n.name, detail: n.label || 'Nodo', inner: true })),
            ...(scope.inputs.length ? [{ key: 'input', detail: 'Datos de entrada', inner: true }] : []),
            ...(scope.variables.length ? [{ key: 'vars', detail: 'Variables', inner: true }] : []),
            { key: 'global', detail: 'Fecha y hora', inner: true },
        ];
    }
    const [root, ...path] = parent;
    if (root === 'vars' && path.length === 0) {
        return scope.variables.map((v) => ({ key: v.key, detail: v.secret ? 'Secreta' : v.value, inner: false }));
    }
    if (root === 'global' && path.length === 0) {
        return GLOBALS.map((g) => ({ key: g.key, detail: g.label, inner: false }));
    }
    const node = scope.nodes.find((n) => n.name === root);
    if (root === 'input' && !node && path.length === 0) {
        return scope.inputs.map((i) => ({ key: i.key, detail: String(i.default ?? ''), inner: false }));
    }
    if (!node) return [];
    if (node.output === undefined) {
        const fields = path.length === 0 ? (node.fields ?? []) : [];
        return fields.map((f) => ({ key: f.key, detail: f.label, inner: false }));
    }
    const inner = path[0] === 'data' ? path.slice(1) : path;
    try {
        return childrenOf(navigate(root, node.output, inner.join('.'))).map(({ key, value }) => ({
            key,
            detail: describe(value),
            inner: childrenOf(value).length > 0,
        }));
    } catch {
        return [];
    }
}

function complete(scope: () => ExpressionScope) {
    return (context: CompletionContext): CompletionResult | null => {
        const line = context.state.doc.lineAt(context.pos);
        const path = openExpression(line.text.slice(0, context.pos - line.from));
        if (path === null) return null;
        const parts = path.split('.');
        const word = parts.pop()!;
        // En el orden del flujo, no por orden alfabético: los nodos más cercanos suelen ser los que se buscan.
        const options: Completion[] = suggestions(parts, scope()).map(({ key, detail, inner }, i, all) => ({
            label: key,
            boost: Math.max(-99, all.length - i - 99),
            detail,
            type: inner ? 'namespace' : 'property',
            apply: (view, _completion, from, to) => {
                // Un dato con más dentro sigue con «.»; uno final cierra la expresión si hacía falta.
                // Un dato final deja el cursor fuera de la expresión, para seguir escribiendo el texto.
                const closing = /^\s*\}\}/.exec(view.state.sliceDoc(to, to + 4))?.[0];
                const insert = key + (inner ? '.' : closing ? '' : '}}');
                const anchor = from + insert.length + (!inner && closing ? closing.length : 0);
                view.dispatch({ changes: { from, to, insert }, selection: { anchor } });
                if (inner) startCompletion(view);
            },
        }));
        return options.length ? { from: context.pos - word.length, options, validFor: /^\w*$/ } : null;
    };
}

/** Escribir `{{` cierra con `}}`; las comillas no se cierran solas, que en un mensaje estorban. */
const brackets = [
    closeBrackets(),
    EditorState.languageData.of(() => [{ closeBrackets: { brackets: ['{', '[', '('] } }]),
];

/** Autocompletado de nodos, variables y datos dentro de `{{ }}`. */
export const expressionCompletion = (scope: () => ExpressionScope) => [
    autocompletion({ override: [complete(scope)], icons: false, activateOnTyping: true }),
    brackets,
];

/** Una línea: Intro no hace nada y lo pegado con saltos se une con espacios. */
export const singleLine = [
    Prec.high(keymap.of([{ key: 'Enter', run: () => true }])),
    EditorState.transactionFilter.of((tr) => {
        if (!tr.docChanged || tr.newDoc.lines === 1) return tr;
        const text = tr.newDoc.toString().replace(/\r?\n/g, ' ');
        return [tr, { changes: { from: 0, to: tr.newDoc.length, insert: text }, sequential: true }];
    }),
];
