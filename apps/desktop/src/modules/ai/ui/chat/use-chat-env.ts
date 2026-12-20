import { useMemo } from 'react';
import { useFlowStoreApi } from '@/modules/flows/core/use-flow-store';
import { useNodeSpecs } from '@/modules/flows/plugins/specs';
import { useEditor } from '@/modules/flows/ui/use-editor';
import type { ChatEnv } from '../../stores/chat-actions';

/** El editor de esta pestaña, como lo necesita el asistente para trabajar en él. */
export function useChatEnv(): ChatEnv {
    const flow = useFlowStoreApi();
    const specs = useNodeSpecs();
    const { openNode } = useEditor();
    return useMemo(() => ({ flow, specs, reveal: openNode }), [flow, specs, openNode]);
}
