import { useEffect } from 'react';
import type { AiConfig, AiEffort, AiProvider } from '@flux/api';
import { Button } from '@flux/ui/button';
import { chosenModel } from '@/modules/ai/core/providers';
import { readyProviders, useKeysStore } from '@/modules/ai/stores/keys-store';
import { ModelPicker } from '@/modules/ai/ui/components/model-picker';
import { openSettings } from '@/modules/settings/ui/screens';
import { useUserStore } from '@/shared/stores/user-store';
import type { CustomFieldProps } from './config-form';

/** El modelo de un nodo: el del asistente mientras no se elija otro. Como `chosen` en `plugins/ai/mod.rs`. */
export function AiModelField({ value, config, onChange }: CustomFieldProps) {
    const ai = useUserStore((s) => s.ai);
    const keys = useKeysStore();
    useEffect(() => {
        if (!useKeysStore.getState().loaded) void useKeysStore.getState().load();
    }, []);

    // Un flujo que corre solo no puede gastar el plan de Claude Code de la persona.
    const providers: AiProvider[] = readyProviders(ai, keys).filter((id) => id !== 'claudeCode');
    const ownProvider = config.provider as AiProvider | null | undefined;
    const own = !!(value || ownProvider);
    const inherits = !own && ai.provider !== 'claudeCode';
    const provider = ownProvider ?? (ai.provider === 'claudeCode' ? providers[0] : ai.provider);
    const settings = (
        <Button variant="link" size="xs" className="h-auto p-0 text-[11px]" onClick={() => openSettings('ai')}>
            Abrir Ajustes › IA
        </Button>
    );
    if (!provider || (keys.loaded && provider !== 'local' && !providers.includes(provider))) {
        return (
            <p role="alert" className="text-[11px] leading-snug text-destructive">
                {provider
                    ? 'Falta la clave del proveedor de este modelo.'
                    : 'Los nodos no pueden usar tu plan de Claude Code: hace falta una clave o un modelo en tu equipo.'}{' '}
                {settings}
            </p>
        );
    }

    const effort = (inherits ? ai.effort?.[provider] : config.effort) as AiEffort | null | undefined;
    const shown: AiConfig = { ...ai, provider, effort: { [provider]: effort ?? undefined } };
    const model = value || (own || inherits ? chosenModel(shown) : undefined);
    const set = (patch: { provider?: AiProvider; model?: string; effort?: AiEffort | null }) =>
        onChange({ provider, model: model ?? '', effort: effort ?? null, ...patch });

    return (
        <>
            <ModelPicker
                config={shown}
                ready={keys.loaded}
                value={model}
                onChange={(id) => set({ model: id })}
                providers={providers}
                onProvider={(id) =>
                    set({ provider: id, model: chosenModel({ ...ai, provider: id }) ?? '', effort: null })
                }
                onSettings={() => openSettings('ai')}
                onEffort={(level) => set({ effort: level ?? null })}
                className="w-full"
            />
            <div className="flex min-h-5 items-center justify-between text-[11px] text-muted-foreground">
                {inherits ? 'El mismo que el asistente.' : own ? 'Solo para este nodo.' : 'Elige uno para este nodo.'}
                {own && ai.provider !== 'claudeCode' && (
                    <Button
                        variant="link"
                        size="xs"
                        className="h-auto p-0 text-[11px]"
                        onClick={() => onChange({ provider: null, model: '', effort: null })}
                    >
                        Usar el del asistente
                    </Button>
                )}
            </div>
        </>
    );
}
