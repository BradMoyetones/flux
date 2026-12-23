import { useEffect } from 'react';
import { create } from 'zustand';
import { Bot, Braces, BrainCircuit, CalendarDays, Clock, Cloud, Code, Database, FileCode, FolderSearch, GitBranch, Globe, Hand, HardDrive, Mail, MessageCircle, MessageSquare, Plug, Puzzle, Repeat, Sheet, Signpost, Split, SquareTerminal, Tags, TextSearch, Timer, Webhook, Workflow, type LucideIcon } from 'lucide-react';
import { api, type FieldCondition, type NodeField, type NodeSpec } from '@flux/api';
import { accountsOf, CONNECTORS } from '@/modules/connections/connectors';
import { newToken } from './webhook-field';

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

const ICONS: Record<string, LucideIcon> = { Bot, Braces, BrainCircuit, CalendarDays, Clock, Cloud, Code, Database, FileCode, FolderSearch, GitBranch, Globe, Hand, HardDrive, Mail, MessageCircle, MessageSquare, Plug, Repeat, Sheet, Signpost, Split, SquareTerminal, Tags, TextSearch, Timer, Webhook, Workflow };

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
    const holds = (c: FieldCondition): boolean =>
        c.values.includes(fieldValue(fields, c.key, config)) !== c.negate || c.or.some(holds);
    return fields.filter((field) => field.when.every(holds));
}

/** Los obligatorios vacíos: los mismos que `resolve_fields` rechaza al ejecutar con «Falta …». */
export function missingFields(fields: NodeField[], config: Config): NodeField[] {
    return activeFields(fields, config).filter(
        (field) => field.required && !String(fieldValue(fields, field.key, config) ?? '').trim()
    );
}

/** El campo del que se queja un error de validación: «Falta «URL»», ««Límite» debe ser un número…». */
export function fieldOfError(fields: NodeField[], config: Config, error: string): NodeField | undefined {
    const label = /^(?:Falta )?«([^»]+)»/.exec(error)?.[1];
    return label ? activeFields(fields, config).find((field) => field.label === label) : undefined;
}

export function defaultConfig(spec: NodeSpec): Config {
    return Object.fromEntries(
        spec.fields.filter((f) => f.default !== null).map((f) => [f.key, structuredClone(f.default)]),
    );
}

const usesAccount = (spec: NodeSpec, config: Config) =>
    activeFields(spec.fields, config).some((f) => f.key === spec.connector?.account);

/** El servicio que usa el nodo y la cuenta con la que trabaja. Nada si con esta configuración no usa ninguna. */
export function accountOf(spec: NodeSpec | undefined, config: Config) {
    const connector = spec?.connector && CONNECTORS.find((c) => c.id === spec.connector!.id);
    if (!connector || !usesAccount(spec, config)) return undefined;
    return { connector, account: String(fieldValue(spec.fields, spec.connector!.account, config) ?? '') };
}

/** La configuración de un nodo recién añadido: con una cuenta puesta, si ya hay alguna conectada. */
export function newConfig(spec: NodeSpec): Config {
    const accounts = accountsOf(spec.connector?.id);
    const account = accounts.find((a) => a.tone === 'success') ?? accounts[0];
    // Cada webhook nace con su dirección: copiar el nodo la copia, y activar los dos avisa.
    const hook = spec.fields.find((f) => f.kind === 'custom' && f.component === 'webhook-url');
    return {
        ...defaultConfig(spec),
        // Sin ninguna conectada, que se vea que falta elegirla.
        ...(spec.connector && usesAccount(spec, {}) && { [spec.connector.account]: account?.id ?? '' }),
        ...(hook && { [hook.key]: newToken() }),
    };
}

/** Opciones de un selector. Una que ya no se ofrece sigue visible en los nodos que la usan. */
export function fieldChoices(field: NodeField & { kind: 'select' }, value: string) {
    if (field.options.some((o) => o.value === value)) return field.options;
    if (field.open) return [...field.options, { value, label: value }];
    const label = field.retired.find((o) => o.value === value)?.label ?? `${value} (ya no disponible)`;
    return [...field.options, { value, label }];
}
