import { expect, it } from 'vitest';
import type { AiMode } from '@flux/api';
import { asksFor, nextMode } from './permissions';
import type { ApprovalKind } from './tools/types';

it('manual pregunta por todo, aceptar cambios solo por lo que no es el lienzo y autónomo por nada', () => {
    const kinds: ApprovalKind[] = ['edit', 'run', 'code', 'app'];
    const asked = (mode: AiMode) => kinds.filter((kind) => asksFor(mode, kind));
    expect(asked('manual')).toEqual(kinds);
    expect(asked('edits')).toEqual(['run', 'code', 'app']);
    expect(asked('auto')).toEqual([]);
    expect(nextMode(nextMode(nextMode('manual')))).toBe('manual');
});
