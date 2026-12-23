import { useMemo } from 'react';
import { useTheme } from 'next-themes';
import { useFlowStoreApi } from '@/modules/flows/core/use-flow-store';
import { useNodeSpecs } from '@/modules/flows/plugins/specs';
import { useEditor } from '@/modules/flows/ui/use-editor';
import { openSettings } from '@/modules/settings/ui/screens';
import { useColorTheme } from '@/shared/contexts/color-theme-provider';
import type { ColorTheme } from '@/shared/utils/themes';
import type { ChatEnv } from '../../stores/chat-actions';

/** El editor de esta pestaña, como lo necesita el asistente para trabajar en él. */
export function useChatEnv(): ChatEnv {
    const flow = useFlowStoreApi();
    const specs = useNodeSpecs();
    const { openNode, arrange } = useEditor();
    const { theme = 'system', setTheme } = useTheme();
    const { colorTheme, setColorTheme } = useColorTheme();
    return useMemo(
        () => ({
            flow,
            specs,
            reveal: openNode,
            show: (place) => {
                if (place.what === 'settings') openSettings(place.section, place.connector);
                else if (place.what === 'flow_settings') arrange({ right: { kind: 'flow' } });
                else arrange({ bottom: true, run: place.run ?? null });
            },
            appearance: {
                get: () => ({ theme, color: colorTheme }),
                set: (change) => {
                    if (change.theme !== undefined) setTheme(change.theme);
                    if (change.color !== undefined) setColorTheme(change.color as ColorTheme);
                },
            },
        }),
        [flow, specs, openNode, arrange, theme, setTheme, colorTheme, setColorTheme]
    );
}
