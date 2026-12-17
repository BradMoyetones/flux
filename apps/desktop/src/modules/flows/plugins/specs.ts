import { useEffect } from 'react';
import { create } from 'zustand';
import { Database, GitBranch, Globe, MessageSquare, Puzzle, Wrench, type LucideIcon } from 'lucide-react';
import { api, type NodeField, type NodeSpec } from '@flux/api';

/**
 * Los nodos se describen en Rust. Aquí solo se piden una vez y se leen: añadir un nodo no
 * necesita cambios en la interfaz.
 */
const useStore = create<{ specs: NodeSpec[] }>(() => ({ specs: [] }));

let request: Promise<void> | undefined;

export function useNodeSpecs(): NodeSpec[] {
    useEffect(() => {
        request ??= api.nodes.list().then((specs) => useStore.setState({ specs })).catch((e) => {
            request = undefined;
            console.error('No se pudieron leer los tipos de nodo:', e);
        });
    }, []);
    return useStore((s) => s.specs);
}

export function useNodeSpec(type: string | undefined): NodeSpec | undefined {
    return useNodeSpecs().find((spec) => spec.type === type);
}

const ICONS: Record<string, LucideIcon> = { Database, GitBranch, Globe, MessageSquare, Puzzle, Wrench };

export function nodeIcon(name: string | undefined): LucideIcon {
    return ICONS[name ?? ''] ?? Puzzle;
}

type Config = Record<string, unknown>;

/** Valor guardado o, si falta, el inicial. Igual que `NodeSpec::value` en Rust. */
export function fieldValue(spec: NodeSpec, key: string, config: Config): unknown {
    return config[key] ?? spec.fields.find((f) => f.key === key)?.default;
}

/** Campos que existen con esta configuración. Igual que `NodeSpec::active_fields` en Rust. */
export function activeFields(spec: NodeSpec, config: Config): NodeField[] {
    return spec.fields.filter((field) =>
        field.when.every((c) => c.values.includes(fieldValue(spec, c.key, config)) !== c.negate));
}

export function defaultConfig(spec: NodeSpec): Config {
    return Object.fromEntries(
        spec.fields.filter((f) => f.default !== null).map((f) => [f.key, structuredClone(f.default)]),
    );
}

/** Opciones de un selector. Una que ya no se ofrece sigue visible en los nodos que la usan. */
export function fieldChoices(field: NodeField & { kind: 'select' }, value: string) {
    if (field.options.some((o) => o.value === value)) return field.options;
    const label = field.retired.find((o) => o.value === value)?.label ?? `${value} (ya no disponible)`;
    return [...field.options, { value, label }];
}
