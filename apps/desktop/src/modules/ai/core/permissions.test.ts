import { expect, it } from 'vitest';
import type { AiMode } from '@flux/api';
import { asksFor, grantOf, nextMode } from './permissions';
import type { ApprovalKind } from './tools/types';

it('manual pregunta por todo, aceptar cambios solo por lo que no es el lienzo y autónomo por nada', () => {
    const kinds: ApprovalKind[] = ['edit', 'run', 'code', 'app'];
    const asked = (mode: AiMode) => kinds.filter((kind) => asksFor(mode, kind));
    expect(asked('manual')).toEqual(kinds);
    expect(asked('edits')).toEqual(['run', 'code', 'app']);
    expect(asked('auto')).toEqual([]);
    expect(nextMode(nextMode(nextMode('manual')))).toBe('manual');
});

it('«Siempre esto» vale para esa herramienta, no para todo lo que no se deshace', () => {
    const grant = (tool: string, kind: ApprovalKind) => grantOf({ tool, approval: { kind } });
    expect(grant('find_whatsapp_chats', 'app')).not.toBe(grant('delete_flow', 'app'));
    expect(grant('add_node', 'edit')).toBe(grant('update_node', 'edit'));
});
