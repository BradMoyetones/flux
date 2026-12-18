import { describe, expect, it } from 'vitest';
import { longDate, parseNotes } from './notes';

// latest.md y una copia por versión (X.Y.Z.md), que la web publica.
const releases = import.meta.glob<string>('@releases/*.md', { query: '?raw', import: 'default', eager: true });

describe('notas de la versión', () => {
    it.each(Object.entries(releases))('%s está bien escrita', (file, raw) => {
        const notes = parseNotes(raw);
        expect(notes.description).toBeTruthy();
        expect(notes.date).toMatch(/^\d{4}-\d{2}-\d{2}$/);
        const version = file.match(/(\d+\.\d+\.\d+)\.md$/)?.[1];
        if (version) expect(notes.version).toBe(`v${version}`);
        const ids = notes.headings.map((h) => h.id);
        expect(new Set(ids).size).toBe(ids.length);
        for (const { to } of notes.highlights) if (to) expect(ids).toContain(to);
    });

    it('cada versión publicada tiene su copia', () => {
        const latest = parseNotes(Object.entries(releases).find(([f]) => f.endsWith('latest.md'))![1]);
        expect(Object.keys(releases).some((f) => f.endsWith(`${latest.version!.slice(1)}.md`))).toBe(true);
    });

    it('saca el índice sin confundirse con el código', () => {
        const { headings } = parseNotes('## ¿Qué cambió?\n\n```bash\n## esto no\n```\n\n### El nodo `HTTP`\n');
        expect(headings).toEqual([
            { id: 'que-cambio', title: '¿Qué cambió?', depth: 2 },
            { id: 'el-nodo-http', title: 'El nodo HTTP', depth: 3 },
        ]);
    });

    it('se lee aunque la cabecera falte, sea de otra versión o esté rota', () => {
        expect(parseNotes('- algo')).toMatchObject({ title: 'Novedades', body: '- algo', highlights: [] });
        const old = parseNotes('---\ntitle: Flux v1\ndate: 1 de mayo de 2026\nhighlights: nada\n---\n- algo');
        expect(old).toMatchObject({ title: 'Flux v1', highlights: [] });
        expect(longDate(old.date!)).toBe('1 de mayo de 2026');
        expect(parseNotes('---\ntitle: [\n---\nalgo').body).toContain('algo');
    });
});
