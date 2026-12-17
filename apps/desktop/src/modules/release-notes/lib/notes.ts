import frontMatter from 'front-matter';
import { z } from 'zod';
import { plain } from '@/shared/utils/plain';

/** Lo que encabeza la página. Las notas pueden ser de otra versión: lo que falte o no valga se ignora. */
const header = z.object({
    title: z.string().catch('Novedades'),
    description: z.string().optional().catch(undefined),
    version: z.string().optional().catch(undefined),
    /** AAAA-MM-DD, entre comillas. */
    date: z.string().optional().catch(undefined),
    highlights: z.array(z.object({ title: z.string(), text: z.string(), to: z.string().optional() })).catch([]),
});

export interface Heading {
    id: string;
    title: string;
    depth: number;
}

/** El ancla de un título. Sale del texto, así el índice y la página coinciden sin hablarse. */
export const slug = (text: string) =>
    plain(text)
        .replace(/[^a-z0-9\s-]/g, '')
        .trim()
        .replace(/[\s-]+/g, '-');

export function parseNotes(raw: string) {
    let source: { attributes: unknown; body: string } = { attributes: {}, body: raw };
    try {
        source = frontMatter(raw);
    } catch {
        // Sin cabecera válida se muestra el texto.
    }
    // Un `#` dentro de un bloque de código no es un título.
    const text = source.body.replace(/^```[\s\S]*?^```/gm, '');
    const headings: Heading[] = [...text.matchAll(/^(#{2,3})\s+(.+)$/gm)].map(([, marks, title]) => {
        const clean = title.replace(/[*`]/g, '').trim();
        return { id: slug(clean), title: clean, depth: marks.length };
    });
    return { ...header.parse(source.attributes ?? {}), body: source.body, headings };
}

/** «14 de octubre de 2026». Las notas antiguas ya la traen escrita así. */
export function longDate(date: string): string {
    if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) return date;
    return new Date(`${date}T00:00`).toLocaleDateString('es', { day: 'numeric', month: 'long', year: 'numeric' });
}
