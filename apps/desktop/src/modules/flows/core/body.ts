import { LanguageDescription } from '@codemirror/language';
import { languages } from '@codemirror/language-data';
import beautify from 'js-beautify';

/** Lo que no es ningún lenguaje conocido. Los demás, con el nombre que les da CodeMirror. */
export const PLAIN = 'Texto';

const byName = (name: string) => LanguageDescription.matchLanguageName(languages, name)?.name;

/** El lenguaje de un texto: lo que dice el servidor, si no la extensión de la URL, si no el propio texto. */
export function languageOf(text: string, contentType = '', url = ''): string {
    // `text/x-python` → `python`; `application/ld+json` → `json`.
    const subtype = contentType.toLowerCase().split(';')[0].split('/')[1]?.trim() ?? '';
    const fromType = [subtype.split('+')[1], subtype.replace(/^x-/, '')].find((name) => name && byName(name));
    if (fromType) return byName(fromType)!;

    const file = pathOf(url).split('/').pop();
    const fromFile = file && LanguageDescription.matchFilename(languages, file)?.name;
    if (fromFile) return fromFile;

    const start = text.trimStart().slice(0, 200);
    if (/^[[{]/.test(start) && isJson(text)) return 'JSON';
    if (start.startsWith('<?xml')) return 'XML';
    if (start.startsWith('<')) return 'HTML';
    // `#!/usr/bin/env python3` → `python`; `#!/bin/bash` → `bash`.
    const interpreter = start.match(/^#!\S*?(?:env\s+)?(\w+?)\d*\s/)?.[1];
    return (interpreter && byName(interpreter)) || PLAIN;
}

function pathOf(url: string) {
    try {
        return new URL(url).pathname;
    } catch {
        return '';
    }
}

function isJson(text: string) {
    try {
        JSON.parse(text);
        return true;
    } catch {
        return false;
    }
}

const MARKUP = { indent_size: 2, wrap_line_length: 0, max_preserve_newlines: 1, extra_liners: [] };

/** Los que suelen llegar comprimidos en una línea. Un archivo de código ya viene sangrado por quien lo escribió. */
const FORMATTERS: Record<string, (text: string) => string> = {
    JSON: (text) => JSON.stringify(JSON.parse(text), null, 2),
    'JSON-LD': (text) => JSON.stringify(JSON.parse(text), null, 2),
    HTML: (text) => beautify.html(text, MARKUP),
    XML: (text) => beautify.html(text, MARKUP),
    CSS: (text) => beautify.css(text, { indent_size: 2 }),
    SCSS: (text) => beautify.css(text, { indent_size: 2 }),
    LESS: (text) => beautify.css(text, { indent_size: 2 }),
    JavaScript: (text) => beautify.js(text, { indent_size: 2 }),
};

export const canFormat = (lang: string) => lang in FORMATTERS;

/** La extensión con la que se guarda un texto de ese lenguaje. */
export const extensionOf = (lang: string) =>
    LanguageDescription.matchLanguageName(languages, lang)?.extensions[0] ?? 'txt';

/** Sangrar algo más largo que no sea JSON deja la ventana parada demasiado tiempo. */
const LONG_MARKUP = 1_000_000;

/** El texto bien sangrado. Si no se puede, tal cual. */
export function pretty(text: string, lang: string): string {
    if (text.length > LONG_MARKUP && !lang.startsWith('JSON')) return text;
    try {
        return FORMATTERS[lang]?.(text) ?? text;
    } catch {
        return text;
    }
}

/** Cualquier valor como texto para el visor: los textos tal cual, lo demás como JSON. */
export function asText(value: unknown, contentType?: string, url?: string): { text: string; lang: string } {
    if (typeof value === 'string') return { text: value, lang: languageOf(value, contentType, url) };
    return { text: JSON.stringify(value, null, 2) ?? String(value), lang: 'JSON' };
}

/** Lo que devuelve un nodo que hace peticiones: se reconoce por la forma, no por el tipo de nodo. */
export interface Response {
    statusCode?: number;
    url?: string;
    durationMs?: number;
    headers: Record<string, string>;
    statusText?: string;
    httpVersion?: string;
    sizeBytes?: number;
    timings?: { dnsMs: number; connectMs: number; waitMs: number; downloadMs: number };
    cookies?: unknown;
    /** Las mismas cookies, con el sitio que envió cada una. */
    cookieList?: { name: string; value: string; domain: string }[];
    redirects?: {
        statusCode: number;
        method: string;
        url: string;
        headers: Record<string, string>;
        durationMs: number;
    }[];
    /** Lo que se envió, con las claves tapadas. */
    request?: {
        method: string;
        url: string;
        headers: Record<string, string>;
        certificate?: { file: string; subject: string; expiresAt: string };
    };
    body: unknown;
    /** `base64` si es un archivo: una imagen, un PDF… */
    bodyEncoding?: string;
}

/** Con qué nombre se guarda el archivo que respondió: el de su dirección o, si no tiene, uno según su tipo. */
export function fileNameOf({ url = '', headers }: Response): string {
    const last = pathOf(url).split('/').pop() ?? '';
    if (/\.\w+$/.test(last)) return decoded(last);
    const subtype = headers['content-type']?.split(';')[0].split('/')[1]?.trim();
    return `respuesta.${subtype && /^\w+$/.test(subtype) ? subtype : 'bin'}`;
}

const decoded = (text: string) => {
    try {
        return decodeURIComponent(text);
    } catch {
        return text;
    }
};

export function asResponse(value: unknown): Response | null {
    if (!value || typeof value !== 'object' || !('body' in value) || !('headers' in value)) return null;
    return value.headers && typeof value.headers === 'object' ? (value as Response) : null;
}

export interface GraphqlError {
    message: string;
    /** Dónde falló: `pedidos.1.total`. */
    path: string;
    code: string;
}

/** Los errores de una respuesta GraphQL, que puede llegar con un 200. Se reconoce por la forma. */
export function graphqlErrors({ body, request }: Response): GraphqlError[] {
    if (!body || typeof body !== 'object' || !('errors' in body) || !Array.isArray(body.errors)) return [];
    // Otras API también usan `errors`.
    if (!('data' in body) && !request?.headers.accept?.includes('graphql')) return [];
    const errors = body.errors as { message?: unknown; path?: unknown[]; extensions?: { code?: unknown } }[];
    if (!errors.every((error) => typeof error?.message === 'string')) return [];
    return errors.map(({ message, path, extensions }) => ({
        message: String(message),
        path: Array.isArray(path) ? path.join('.') : '',
        code: String(extensions?.code ?? ''),
    }));
}

/** Para que las rutas relativas de una página (estilos, imágenes) apunten a su sitio. */
export function withBase(html: string, url: string): string {
    const base = `<base href="${url.replaceAll('&', '&amp;').replaceAll('"', '&quot;')}">`;
    const head = html.match(/<head(\s[^>]*)?>/i);
    return head ? html.replace(head[0], head[0] + base) : base + html;
}

export function bytes(text: string | number): string {
    const size = typeof text === 'number' ? text : new TextEncoder().encode(text).length;
    if (size < 1024) return `${size} B`;
    if (size < 1024 * 1024) return `${Math.round(size / 1024)} KB`;
    return `${(size / 1024 / 1024).toFixed(1).replace('.', ',')} MB`;
}
