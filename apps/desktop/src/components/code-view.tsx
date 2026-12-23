import { useEffect, useRef } from 'react';
import { closeCompletion } from '@codemirror/autocomplete';
import { defaultKeymap, history, historyKeymap, indentWithTab } from '@codemirror/commands';
import {
    bracketMatching,
    codeFolding,
    foldGutter,
    foldKeymap,
    HighlightStyle,
    indentOnInput,
    syntaxHighlighting,
} from '@codemirror/language';
import { closeSearchPanel, highlightSelectionMatches, search, searchKeymap } from '@codemirror/search';
import { Compartment, EditorState, StateEffect, StateField } from '@codemirror/state';
import {
    Decoration,
    drawSelection,
    EditorView,
    highlightActiveLine,
    highlightActiveLineGutter,
    keymap,
    lineNumbers,
    placeholder as hint,
} from '@codemirror/view';
import { tags as t } from '@lezer/highlight';
import { cn } from 'cn';
import { loadLanguage } from './languages';

// Los colores de github-light y github-dark, los mismos de las notas de versión (Shiki).
// `light-dark()` sigue al tema de la app, que fija `color-scheme`.
const tone = (light: string, dark: string) => `light-dark(${light}, ${dark})`;
const KEYWORD = tone('#d73a49', '#f97583');
const STRING = tone('#032f62', '#9ecbff');
const COMMENT = tone('#6a737d', '#8b949e');
const ENTITY = tone('#6f42c1', '#b392f0');
const CONSTANT = tone('#005cc5', '#79b8ff');
const TAG = tone('#22863a', '#85e89d');
const VARIABLE = tone('#e36209', '#ffab70');

export const highlight = HighlightStyle.define([
    {
        tag: [t.keyword, t.operatorKeyword, t.controlKeyword, t.definitionKeyword, t.moduleKeyword, t.modifier],
        color: KEYWORD,
    },
    { tag: [t.string, t.special(t.string), t.regexp, t.attributeValue, t.url], color: STRING },
    { tag: [t.comment, t.lineComment, t.blockComment, t.docComment, t.meta, t.documentMeta], color: COMMENT },
    {
        tag: [t.function(t.variableName), t.function(t.propertyName), t.className, t.typeName, t.attributeName],
        color: ENTITY,
    },
    { tag: [t.number, t.bool, t.null, t.atom, t.constant(t.variableName), t.propertyName, t.self], color: CONSTANT },
    { tag: [t.tagName, t.heading], color: TAG },
    { tag: [t.special(t.variableName), t.labelName], color: VARIABLE },
    { tag: t.invalid, color: KEYWORD },
    { tag: t.heading, fontWeight: '600' },
    { tag: t.strong, fontWeight: '600' },
    { tag: t.emphasis, fontStyle: 'italic' },
    { tag: t.link, textDecoration: 'underline' },
]);

const PRIMARY = (amount: number) => `color-mix(in oklab, var(--primary) ${amount}%, transparent)`;

/** Hecho con los tokens de la app: sin fondo propio, la fuente mono y el color del tema. */
const theme = EditorView.theme({
    '&': { height: '100%', fontSize: '12px', color: 'var(--foreground)', backgroundColor: 'transparent' },
    '&.cm-focused': { outline: 'none' },
    '.cm-scroller': {
        fontFamily: 'var(--font-mono)',
        lineHeight: '1.6',
        scrollbarWidth: 'thin',
        scrollbarColor: 'var(--border) transparent',
    },
    '.cm-content': { padding: '6px 0', caretColor: 'var(--primary)' },
    '.cm-line': { padding: '0 12px 0 4px' },
    '.cm-cursor': { borderLeftColor: 'var(--primary)' },
    '&.cm-focused > .cm-scroller > .cm-selectionLayer .cm-selectionBackground, .cm-selectionBackground': {
        backgroundColor: `${PRIMARY(22)} !important`,
    },
    '.cm-selectionMatch': { backgroundColor: PRIMARY(12) },
    '.cm-searchMatch': { backgroundColor: PRIMARY(22), borderRadius: '2px' },
    '.cm-searchMatch.cm-searchMatch-selected': { backgroundColor: PRIMARY(45) },
    '&.cm-focused .cm-matchingBracket': { backgroundColor: 'var(--muted)', outline: '1px solid var(--border)' },

    // La columna de números se queda fija al hacer scroll a la derecha: con fondo, el código pasa por debajo.
    '.cm-gutters': {
        backgroundColor: 'var(--code-bg, var(--background))',
        border: 'none',
        color: 'var(--muted-foreground)',
    },
    '.cm-lineNumbers .cm-gutterElement': { minWidth: '26px', padding: '0 4px 0 8px', opacity: '0.6' },
    '.cm-activeLineGutter': { backgroundColor: 'transparent' },
    '.cm-activeLine': { backgroundColor: 'transparent' },
    '&.cm-focused .cm-activeLine': { backgroundColor: 'color-mix(in oklab, var(--muted) 60%, transparent)' },
    '.cm-placeholder': { color: 'var(--muted-foreground)' },
    '.cm-lineNumbers .cm-activeLineGutter': { opacity: '1', color: 'var(--foreground)' },
    '.cm-foldGutter .cm-gutterElement': {
        display: 'flex',
        alignItems: 'center',
        justifyContent: 'center',
        width: '14px',
    },
    '.cm-fold': { display: 'flex', cursor: 'pointer', opacity: '0', transition: 'opacity 120ms, transform 120ms' },
    '.cm-fold[data-open=true]': { transform: 'rotate(90deg)' },
    '.cm-gutters:hover .cm-fold, .cm-fold[data-open=false]': { opacity: '1' },
    '.cm-foldPlaceholder': {
        margin: '0 4px',
        padding: '0 6px',
        border: 'none',
        borderRadius: '4px',
        backgroundColor: 'var(--muted)',
        color: 'var(--muted-foreground)',
        fontFamily: 'var(--font-sans)',
    },

    // La búsqueda, con la forma de los inputs y botones de la app.
    '.cm-panels': { backgroundColor: 'var(--background)', color: 'var(--foreground)' },
    '.cm-panels.cm-panels-top': { borderBottom: '1px solid var(--border)' },
    '.cm-search': {
        position: 'relative',
        display: 'flex',
        flexWrap: 'wrap',
        alignItems: 'center',
        gap: '6px',
        padding: '6px 32px 6px 8px',
        fontFamily: 'var(--font-sans)',
        fontSize: '12px',
    },
    '.cm-search br': { display: 'none' },
    '.cm-panel.cm-search .cm-textfield': {
        height: '24px',
        margin: '0',
        padding: '0 8px',
        border: '1px solid var(--input)',
        borderRadius: '6px',
        backgroundColor: 'transparent',
        color: 'inherit',
        fontSize: '12px',
        outline: 'none',
    },
    '.cm-panel.cm-search .cm-textfield:focus': { borderColor: 'var(--ring)', boxShadow: `0 0 0 3px ${PRIMARY(25)}` },
    '.cm-panel.cm-search .cm-button': {
        height: '24px',
        margin: '0',
        padding: '0 8px',
        border: '1px solid var(--border)',
        borderRadius: '6px',
        backgroundColor: 'var(--background)',
        backgroundImage: 'none',
        color: 'inherit',
        fontSize: '12px',
        cursor: 'pointer',
    },
    '.cm-panel.cm-search .cm-button:hover': { backgroundColor: 'var(--muted)' },
    '.cm-panel.cm-search .cm-button:active': { backgroundImage: 'none' },
    '.cm-search label': { display: 'inline-flex', alignItems: 'center', gap: '4px', color: 'var(--muted-foreground)' },
    '.cm-search input[type=checkbox]': { accentColor: 'var(--primary)' },
    // Con `.cm-panel` delante para ganar a los estilos de CodeMirror, que ponen márgenes y la ✕ arriba del todo.
    '.cm-panel.cm-search input, .cm-panel.cm-search button, .cm-panel.cm-search label': { margin: '0' },
    '.cm-panel.cm-search [name=close]': {
        top: '50%',
        right: '6px',
        transform: 'translateY(-50%)',
        display: 'flex',
        alignItems: 'center',
        justifyContent: 'center',
        width: '24px',
        height: '24px',
        borderRadius: '6px',
        color: 'var(--muted-foreground)',
        fontSize: '16px',
        lineHeight: '1',
        cursor: 'pointer',
    },
    '.cm-panel.cm-search [name=close]:hover': { backgroundColor: 'var(--muted)', color: 'var(--foreground)' },
});

const PHRASES = EditorState.phrases.of({
    Find: 'Buscar',
    next: 'Siguiente',
    previous: 'Anterior',
    all: 'Todas',
    'match case': 'Mayúsculas',
    regexp: 'Regex',
    'by word': 'Palabra completa',
    close: 'Cerrar',
    Replace: 'Reemplazar por',
    replace: 'Reemplazar',
    'replace all': 'Reemplazar todas',
    'replaced $ matches': '$ reemplazadas',
    'replaced match on line $': 'reemplazada en la línea $',
    'current match': 'coincidencia actual',
    'on line': 'en la línea',
    'Fold line': 'Plegar',
    'Unfold line': 'Desplegar',
    'folded code': 'código plegado',
    unfold: 'desplegar',
});

const CHEVRON =
    '<svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="m9 18 6-6-6-6"/></svg>';

/** Lo que comparten el visor y el editor. */
const DISPLAY = [
    PHRASES,
    // El editor reserva sitio para el número más largo (99999 si hay 35000 líneas). Vacío, ocupa lo que pidan los que se ven.
    lineNumbers({ formatNumber: (n, { doc }) => (n > doc.lines ? '' : String(n)) }),
    highlightActiveLineGutter(),
    codeFolding(),
    foldGutter({
        markerDOM: (open) => {
            const marker = document.createElement('span');
            marker.className = 'cm-fold';
            marker.dataset.open = String(open);
            marker.innerHTML = CHEVRON;
            return marker;
        },
    }),
    drawSelection(),
    bracketMatching(),
    highlightSelectionMatches(),
    search({ top: true }),
    keymap.of([...searchKeymap, ...foldKeymap]),
    syntaxHighlighting(highlight),
    theme,
];

const BASE = [EditorState.readOnly.of(true), DISPLAY, keymap.of(defaultKeymap)];

/** Tab sangra; Esc y luego Tab sale del editor, como recomienda CodeMirror para el teclado. */
export const EDITING = [
    DISPLAY,
    history(),
    indentOnInput(),
    highlightActiveLine(),
    keymap.of([indentWithTab, ...historyKeymap, ...defaultKeymap]),
];

/**
 * Para el `onEscapeKeyDown` de un diálogo con editores: Escape cierra antes las sugerencias o la búsqueda.
 * El diálogo oye la tecla primero, y el editor no atiende una que ya está cancelada: se cierran aquí.
 */
export function escapeEditor(event: KeyboardEvent) {
    const dom = (event.target as Element).closest<HTMLElement>('.cm-editor');
    const editor = dom && EditorView.findFromDOM(dom);
    if (editor && (closeCompletion(editor) || closeSearchPanel(editor))) event.preventDefault();
}

/** Dónde aparece un texto, sin distinguir mayúsculas. */
export function matchesOf(text: string, query: string): number[] {
    if (!query) return [];
    // Con una expresión y no con `toLowerCase`, que cambia el largo de algunas letras.
    const found = text.matchAll(new RegExp(query.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), 'gi'));
    return Array.from(found, (m) => m.index);
}

/** Lo que se busca y la posición de la vez que se está enseñando. */
const find = StateEffect.define<{ query: string; at?: number }>();
const FOUND = StateField.define({
    create: () => Decoration.none,
    update(marks, { effects, state }) {
        const next = effects.find((effect) => effect.is(find))?.value;
        if (!next) return marks;
        // shortcut: marca las primeras 5.000 veces; si hace falta más, marcar solo lo visible.
        return Decoration.set(
            matchesOf(state.doc.toString(), next.query)
                .slice(0, 5000)
                .map((at) =>
                    Decoration.mark({
                        class: at === next.at ? 'rounded-xs bg-warning/80 text-background [&_*]:text-background!' : 'rounded-xs bg-warning/35',
                    }).range(at, at + next.query.length)
                )
        );
    },
    provide: (field) => EditorView.decorations.from(field),
});

/**
 * Un texto de solo lectura, coloreado, con plegado y búsqueda (⌘F). Ocupa el alto de su padre y tiene su scroll.
 * `lang`: un nombre o alias de `components/languages.ts`.
 */
export function CodeView({
    value,
    lang,
    wrap = false,
    query = '',
    match = 0,
    className,
}: {
    value: string;
    lang: string;
    wrap?: boolean;
    /** Lo que se busca desde fuera: se marca donde aparezca. */
    query?: string;
    /** Cuál de las veces que aparece se enseña. */
    match?: number;
    className?: string;
}) {
    const host = useRef<HTMLDivElement>(null);
    const view = useRef<EditorView | null>(null);

    useEffect(() => {
        const editor = new EditorView({ parent: host.current! });
        view.current = editor;
        return () => editor.destroy();
    }, []);

    useEffect(() => {
        const editor = view.current;
        if (!editor) return;
        const language = new Compartment();
        editor.setState(
            EditorState.create({
                doc: value,
                extensions: [BASE, FOUND, wrap ? EditorView.lineWrapping : [], language.of([])],
            })
        );
        let current = true;
        loadLanguage(lang)
            ?.then((support) => current && editor.dispatch({ effects: language.reconfigure(support) }))
            .catch(console.error);
        return () => {
            current = false;
        };
    }, [value, lang, wrap]);

    useEffect(() => {
        const editor = view.current;
        if (!editor) return;
        const at = matchesOf(editor.state.doc.toString(), query)[match];
        editor.dispatch({
            effects: [
                find.of({ query, at }),
                ...(at === undefined ? [] : [EditorView.scrollIntoView(at, { y: 'center' })]),
            ],
        });
    }, [value, lang, wrap, query, match]);

    return <div ref={host} className={cn('h-full min-h-0 overflow-hidden select-text', className)} />;
}

/**
 * Un editor de código con el aspecto de `CodeView`: colores, números de línea, plegado, búsqueda (⌘F),
 * deshacer y Tab para sangrar. Ocupa el alto de su padre.
 */
export function CodeEditor({
    value,
    onChange,
    lang,
    placeholder,
    autoFocus = false,
    label,
    className,
}: {
    value: string;
    onChange: (value: string) => void;
    lang: string;
    placeholder?: string;
    autoFocus?: boolean;
    /** Nombre accesible del área de texto. */
    label?: string;
    className?: string;
}) {
    const host = useRef<HTMLDivElement>(null);
    const view = useRef<EditorView | null>(null);
    const language = useRef(new Compartment());
    const changed = useRef(onChange);
    changed.current = onChange;

    useEffect(() => {
        const editor = new EditorView({
            parent: host.current!,
            state: EditorState.create({
                doc: value,
                extensions: [
                    EDITING,
                    language.current.of([]),
                    placeholder ? hint(placeholder) : [],
                    label ? EditorView.contentAttributes.of({ 'aria-label': label }) : [],
                    EditorView.updateListener.of((update) => {
                        if (update.docChanged) changed.current(update.state.doc.toString());
                    }),
                ],
            }),
        });
        view.current = editor;
        if (autoFocus) editor.focus();
        return () => editor.destroy();
        // Se crea una vez: el texto y el lenguaje se actualizan abajo sin perder el cursor ni el historial.
    }, []);

    // Solo cuando cambia desde fuera (otro editor del mismo campo, deshacer del flujo).
    useEffect(() => {
        const editor = view.current;
        if (editor && editor.state.doc.toString() !== value) {
            editor.dispatch({ changes: { from: 0, to: editor.state.doc.length, insert: value } });
        }
    }, [value]);

    useEffect(() => {
        let current = true;
        loadLanguage(lang)
            ?.then((support) => current && view.current?.dispatch({ effects: language.current.reconfigure(support) }))
            .catch(console.error);
        return () => {
            current = false;
        };
    }, [lang]);

    return <div ref={host} className={cn('h-full min-h-0 overflow-hidden', className)} />;
}
