import { useEffect, useRef } from 'react';
import { history, historyKeymap, defaultKeymap } from '@codemirror/commands';
import { Compartment, EditorState, Transaction } from '@codemirror/state';
import { drawSelection, EditorView, keymap, placeholder as hint } from '@codemirror/view';
import { cn } from 'cn';
import { EDITING } from '@/components/code-view';
import { loadLanguage } from '@/components/languages';
import { expressionCompletion, expressionMarks, singleLine } from './expression-language';
import type { ExpressionScope } from './scope';

const PRIMARY = (amount: number) => `color-mix(in oklab, var(--primary) ${amount}%, transparent)`;

/** Con la forma de los `Input` de la app. */
const theme = EditorView.theme({
    '&': { fontSize: 'inherit', color: 'var(--foreground)', backgroundColor: 'transparent' },
    '&.cm-focused': { outline: 'none' },
    '.cm-scroller': { fontFamily: 'inherit', lineHeight: '1.5', scrollbarWidth: 'thin' },
    // En una sola línea la barra taparía el texto.
    '.cm-scroller:has(> [aria-multiline=false])': { scrollbarWidth: 'none' },
    '.cm-content': { padding: '3px 0', caretColor: 'var(--primary)' },
    '.cm-line': { padding: '0 10px' },
    '.cm-cursor': { borderLeftColor: 'var(--primary)' },
    '&.cm-focused > .cm-scroller > .cm-selectionLayer .cm-selectionBackground, .cm-selectionBackground': {
        backgroundColor: `${PRIMARY(22)} !important`,
    },
    '.cm-placeholder': { color: 'var(--muted-foreground)' },
});

/** Las `{{ }}`, y el menú de sugerencias con la forma de los popover. */
const expressions = EditorView.theme({
    '.cm-expression': {
        color: 'var(--primary)',
        backgroundColor: PRIMARY(10),
        borderRadius: '3px',
        fontFamily: 'var(--font-mono)',
        fontSize: '0.92em',
    },
    // En código, los colores del lenguaje van por dentro.
    '.cm-expression span': { color: 'inherit' },
    '.cm-tooltip.cm-tooltip-autocomplete': {
        border: '1px solid var(--border)',
        borderRadius: '8px',
        backgroundColor: 'var(--popover)',
        color: 'var(--popover-foreground)',
        boxShadow: '0 4px 16px rgb(0 0 0 / 0.12)',
        padding: '4px',
        overflow: 'hidden',
    },
    '.cm-tooltip.cm-tooltip-autocomplete > ul': {
        fontFamily: 'var(--font-sans)',
        fontSize: '12px',
        maxHeight: '15em',
        minWidth: '14em',
        maxWidth: '24em',
    },
    '.cm-tooltip.cm-tooltip-autocomplete > ul > li': {
        display: 'flex',
        alignItems: 'baseline',
        gap: '8px',
        padding: '3px 8px',
        borderRadius: '5px',
        lineHeight: '1.5',
    },
    '.cm-tooltip.cm-tooltip-autocomplete > ul > li[aria-selected]': {
        backgroundColor: 'var(--accent)',
        color: 'var(--accent-foreground)',
    },
    '.cm-completionLabel': { fontFamily: 'var(--font-mono)' },
    '.cm-completionDetail': {
        marginLeft: 'auto',
        fontStyle: 'normal',
        color: 'var(--muted-foreground)',
        overflow: 'hidden',
        textOverflow: 'ellipsis',
        whiteSpace: 'nowrap',
    },
    '.cm-completionMatchedText': { textDecoration: 'none', fontWeight: '600' },
});

const PHRASES = EditorState.phrases.of({ Completions: 'Sugerencias' });

/**
 * El editor de un campo que acepta `{{ }}`: resalta las expresiones y sugiere los datos al escribir `{{`.
 * `multiline` deja escribir varias líneas; con `lang` es un editor de código, como el de los scripts.
 */
export function ExpressionEditor({
    id,
    value,
    onChange,
    scope,
    multiline = false,
    lang,
    placeholder,
    label,
    autoFocus = false,
    viewRef,
    className,
}: {
    id?: string;
    value: string;
    onChange: (value: string) => void;
    scope: () => ExpressionScope;
    multiline?: boolean;
    /** Un nombre de `components/languages.ts`. */
    lang?: string;
    placeholder?: string;
    label?: string;
    autoFocus?: boolean;
    /** Para insertar desde fuera (el árbol de datos) donde está el cursor. */
    viewRef?: React.RefObject<EditorView | null>;
    className?: string;
}) {
    const host = useRef<HTMLDivElement>(null);
    const view = useRef<EditorView | null>(null);
    const changed = useRef(onChange);
    changed.current = onChange;
    const scoped = useRef(scope);
    scoped.current = scope;
    const language = useRef(new Compartment());

    useEffect(() => {
        const editor = new EditorView({
            parent: host.current!,
            state: EditorState.create({
                doc: value,
                extensions: [
                    PHRASES,
                    expressions,
                    expressionMarks,
                    expressionCompletion(() => scoped.current()),
                    lang
                        ? EDITING
                        : [theme, history(), drawSelection(), keymap.of([...historyKeymap, ...defaultKeymap])],
                    multiline || lang ? EditorView.lineWrapping : singleLine,
                    language.current.of([]),
                    placeholder ? hint(placeholder) : [],
                    EditorView.contentAttributes.of({
                        ...(id ? { id } : {}),
                        ...(label ? { 'aria-label': label } : {}),
                        'aria-multiline': String(multiline || !!lang),
                    }),
                    EditorView.updateListener.of((update) => {
                        // Lo que llega de fuera no lo ha escrito nadie aquí.
                        const outside = update.transactions.some((tr) => tr.annotation(Transaction.remote));
                        if (update.docChanged && !outside) changed.current(update.state.doc.toString());
                    }),
                ],
            }),
        });
        view.current = editor;
        if (viewRef) viewRef.current = editor;
        if (autoFocus) {
            editor.focus();
            editor.dispatch({ selection: { anchor: editor.state.doc.length } });
        }
        return () => {
            if (viewRef?.current === editor) viewRef.current = null;
            editor.destroy();
        };
        // Se crea una vez: el texto se actualiza abajo sin perder el cursor ni el historial.
    }, []);

    // Solo cuando cambia desde fuera (el otro editor del mismo campo, deshacer del flujo).
    useEffect(() => {
        const editor = view.current;
        if (editor && editor.state.doc.toString() !== value) {
            editor.dispatch({
                changes: { from: 0, to: editor.state.doc.length, insert: value },
                annotations: Transaction.remote.of(true),
            });
        }
    }, [value]);

    useEffect(() => {
        if (!lang) return;
        let current = true;
        loadLanguage(lang)
            ?.then((support) => current && view.current?.dispatch({ effects: language.current.reconfigure(support) }))
            .catch(console.error);
        return () => {
            current = false;
        };
    }, [lang]);

    return <div ref={host} className={cn('min-w-0', lang && 'font-mono text-xs', className)} />;
}
