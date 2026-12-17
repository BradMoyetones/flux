import { describe, expect, it } from 'vitest';
import latest from '@releases/latest.md?raw';
import { longDate, parseNotes } from './notes';

describe('notas de la versión', () => {
    it('las de esta versión están bien escritas', () => {
        const notes = parseNotes(latest);
        expect(notes.description).toBeTruthy();
        expect(notes.date).toMatch(/^\d{4}-\d{2}-\d{2}$/);
        const ids = notes.headings.map((h) => h.id);
        expect(new Set(ids).size).toBe(ids.length);
        for (const { to } of notes.highlights) if (to) expect(ids).toContain(to);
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
