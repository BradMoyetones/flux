import { RotateCcw, Settings2 } from 'lucide-react';
import type { Action } from '@/components/actions';
import { fileActions } from '@/modules/home/ui/flow-actions';
import { useTabId } from '@/shared/state/tab-context';
import { useFlowDirty, useFlowStore } from '../core/use-flow-store';
import { useEditor } from './use-editor';

/** Lo que se puede hacer con el flujo abierto y no tiene atajo: el menú ⋯ de su barra y la paleta de comandos. */
export function useFlowMenu(): Action[] {
    const { arrange } = useEditor();
    const dirty = useFlowDirty(useTabId());
    const name = useFlowStore((s) => s.workflowName);
    const path = useFlowStore((s) => s.workflowPath)!;
    const revert = useFlowStore((s) => s.revert);
    return [
        { label: 'Ajustes del flujo', icon: Settings2, run: () => arrange({ right: { kind: 'flow' } }) },
        { label: 'Descartar los cambios', icon: RotateCcw, disabled: !dirty, run: revert },
        ...fileActions({ name, path }),
    ];
}
