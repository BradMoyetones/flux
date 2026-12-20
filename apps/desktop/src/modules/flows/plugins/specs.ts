import { useEffect } from 'react';
import { create } from 'zustand';
import { Bot, Braces, BrainCircuit, CalendarDays, Clock, Cloud, Database, FolderSearch, GitBranch, Globe, Hand, HardDrive, Mail, MessageCircle, MessageSquare, Plug, Puzzle, Repeat, Sheet, Signpost, Split, Tags, TextSearch, Timer, Workflow, type LucideIcon } from 'lucide-react';
import { api, type NodeField, type NodeSpec } from '@flux/api';
import { accountsOf } from '@/modules/connections/connectors';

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

const ICONS: Record<string, LucideIcon> = { Bot, Braces, BrainCircuit, CalendarDays, Clock, Cloud, Database, FolderSearch, GitBranch, Globe, Hand, HardDrive, Mail, MessageCircle, MessageSquare, Plug, Repeat, Sheet, Signpost, Split, Tags, TextSearch, Timer, Workflow };

/** El nombre de un tipo de nodo, para decirlo fuera del editor. */
export const nodeLabel = (type: string) => useStore.getState().specs.find((s) => s.type === type)?.label ?? type;

export function nodeIcon(name: string | undefined): LucideIcon {
    return ICONS[name ?? ''] ?? Puzzle;
}

type Config = Record<string, unknown>;

/** Valor guardado o, si falta, el inicial. Igual que `value` en `engine/spec.rs`. */
export function fieldValue(fields: NodeField[], key: string, config: Config): unknown {
    return config[key] ?? fields.find((f) => f.key === key)?.default;
}

/** Campos que existen con esta configuración. Igual que `active_fields` en `engine/spec.rs`. */
export function activeFields(fields: NodeField[], config: Config): NodeField[] {
    return fields.filter((field) =>
        field.when.every((c) => c.values.includes(fieldValue(fields, c.key, config)) !== c.negate));
}

export function defaultConfig(spec: NodeSpec): Config {
    return Object.fromEntries(
        spec.fields.filter((f) => f.default !== null).map((f) => [f.key, structuredClone(f.default)]),
    );
}

/** La configuración de un nodo recién añadido: con una cuenta puesta, si ya hay alguna conectada. */
export function newConfig(spec: NodeSpec): Config {
    const accounts = accountsOf(spec.connector?.id);
    const account = accounts.find((a) => a.tone === 'success') ?? accounts[0];
    return { ...defaultConfig(spec), ...(account && { [spec.connector!.account]: account.id }) };
}

/** Opciones de un selector. Una que ya no se ofrece sigue visible en los nodos que la usan. */
export function fieldChoices(field: NodeField & { kind: 'select' }, value: string) {
    if (field.options.some((o) => o.value === value)) return field.options;
    const label = field.retired.find((o) => o.value === value)?.label ?? `${value} (ya no disponible)`;
    return [...field.options, { value, label }];
}
