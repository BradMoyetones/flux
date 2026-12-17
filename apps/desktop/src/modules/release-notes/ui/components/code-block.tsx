import { useEffect, useState } from 'react';

const THEMES = { light: 'github-light', dark: 'github-dark' };

/** Solo los lenguajes que salen en las notas. Se carga al encontrar el primer bloque. */
async function load() {
    const [{ createHighlighterCore }, { createJavaScriptRegexEngine }] = await Promise.all([
        import('shiki/core'),
        import('shiki/engine/javascript'),
    ]);
    return createHighlighterCore({
        themes: [import('shiki/themes/github-light.mjs'), import('shiki/themes/github-dark.mjs')],
        langs: [import('shiki/langs/json.mjs'), import('shiki/langs/bash.mjs'), import('shiki/langs/javascript.mjs')],
        engine: createJavaScriptRegexEngine(),
    });
}

let highlighter: ReturnType<typeof load> | undefined;

export function CodeBlock({ code, language }: { code: string; language: string }) {
    const [html, setHtml] = useState('');

    useEffect(() => {
        let current = true;
        highlighter ??= load();
        highlighter
            .then((shiki) => {
                const lang = shiki.getLoadedLanguages().includes(language) ? language : 'text';
                // `light-dark()` sigue al tema de la app, que fija `color-scheme`.
                if (current) setHtml(shiki.codeToHtml(code, { lang, themes: THEMES, defaultColor: 'light-dark()' }));
            })
            .catch(console.error);
        return () => {
            current = false;
        };
    }, [code, language]);

    const className =
        'my-4 overflow-x-auto rounded-lg bg-muted p-3 font-mono text-xs leading-relaxed select-text [&_pre]:!bg-transparent';
    // Shiki escapa el texto: el HTML es solo suyo.
    if (html) return <div className={className} dangerouslySetInnerHTML={{ __html: html }} />;
    return (
        <div className={className}>
            <pre>{code}</pre>
        </div>
    );
}
