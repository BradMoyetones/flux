import type { Node, XYPosition } from '@xyflow/react';
import type { CanvasNote } from '@flux/api';
import { boxOf } from './connections';
import type { AppNode } from './flow-document';
import type { Box } from './sides';

/** Una nota o un grupo en el lienzo. No son nodos del flujo: ni se ejecutan ni se conectan. */
export type AppNote = Node<{ text: string; color: string }, 'canvas-note' | 'canvas-group'>;

/** Todo lo que se dibuja como nodo en React Flow. */
export type CanvasNode = AppNode | AppNote;

type Kind = CanvasNote['kind'];

/** El archivo guarda el nombre del color, no el color. */
export const NOTE_COLORS: Record<string, { label: string; value: string }> = {
    yellow: { label: 'Amarillo', value: '#eab308' },
    green: { label: 'Verde', value: '#22c55e' },
    blue: { label: 'Azul', value: '#3b82f6' },
    purple: { label: 'Morado', value: '#a855f7' },
    red: { label: 'Rojo', value: '#ef4444' },
    gray: { label: 'Gris', value: '#71717a' },
};
const DEFAULT_COLOR: Record<Kind, string> = { note: 'yellow', group: 'blue' };
export const noteColor = (name: string) => (NOTE_COLORS[name] ?? NOTE_COLORS.gray).value;

export const NOTE_SIZE: Record<Kind, { width: number; height: number }> = {
    note: { width: 220, height: 120 },
    group: { width: 360, height: 220 },
};
/** Lo que deja un grupo alrededor de lo que tiene dentro; arriba, además, su nombre. */
const MARGIN = 20;
const HEADER = 28;

/**
 * Elegir algo le suma 1000 en React Flow: ni así un grupo tapa lo que tiene dentro. Una nota solo
 * queda delante de un nodo mientras está elegida.
 */
const LAYER: Record<Kind, number> = { note: -1, group: -2000 };

const isGroup = (node: CanvasNode): node is AppNote & { type: 'canvas-group' } => node.type === 'canvas-group';
export const isNote = (node: CanvasNode): node is AppNote => node.type === 'canvas-note' || isGroup(node);

export function toAppNote({ id, kind, text, color, position, width, height }: CanvasNote): AppNote {
    return {
        id,
        type: `canvas-${kind}`,
        position,
        width,
        height,
        zIndex: LAYER[kind],
        ariaLabel: `${kind === 'group' ? 'Grupo' : 'Nota'}${text ? `: ${text.split('\n')[0]}` : ' sin texto'}`,
        // Dentro de un grupo se trabaja como si no estuviera: solo se agarra por su cabecera.
        style: kind === 'group' ? { pointerEvents: 'none' } : undefined,
        data: { text, color },
    };
}

export function toCanvasNote(note: AppNote): CanvasNote {
    const { x, y, width, height } = boxOf(note);
    return {
        id: note.id,
        kind: isGroup(note) ? 'group' : 'note',
        text: note.data.text,
        color: note.data.color,
        position: { x: Math.round(x), y: Math.round(y) },
        width: Math.round(width),
        height: Math.round(height),
    };
}

/** Las notas de un archivo. El motor no las mira, así que aquí puede llegar cualquier cosa. */
export function readNotes(raw: Partial<CanvasNote>[] | undefined): CanvasNote[] {
    return (raw ?? []).flatMap((note) => {
        const { id, kind, text, color, position, width, height } = note ?? {};
        if (typeof id !== 'string' || (kind !== 'note' && kind !== 'group')) return [];
        if (!Number.isFinite(position?.x) || !Number.isFinite(position?.y)) return [];
        return {
            id,
            kind,
            text: String(text ?? ''),
            color: String(color ?? DEFAULT_COLOR[kind]),
            position: { x: position!.x, y: position!.y },
            width: Number(width) || NOTE_SIZE[kind].width,
            height: Number(height) || NOTE_SIZE[kind].height,
        };
    });
}

export const newNote = (kind: Kind, { x, y, width, height }: Box): AppNote =>
    toAppNote({
        id: crypto.randomUUID(),
        kind,
        text: '',
        color: DEFAULT_COLOR[kind],
        position: { x, y },
        width,
        height,
    });

/** El grupo que rodea todo eso. */
export function frameOf(boxes: Box[]): Box {
    const x = Math.min(...boxes.map((b) => b.x)) - MARGIN;
    const y = Math.min(...boxes.map((b) => b.y)) - MARGIN - HEADER;
    return {
        x,
        y,
        width: Math.max(...boxes.map((b) => b.x + b.width)) + MARGIN - x,
        height: Math.max(...boxes.map((b) => b.y + b.height)) + MARGIN - y,
    };
}

/** El sitio libre más cercano hacia abajo: una nota nueva no tapa lo que hay. */
export function freeSpot(box: Box, taken: Box[]): Box {
    const under = taken.find(
        (b) => box.x < b.x + b.width && b.x < box.x + box.width && box.y < b.y + b.height && b.y < box.y + box.height
    );
    return under ? freeSpot({ ...box, y: under.y + under.height + MARGIN }, taken) : box;
}

const holds = (group: Box, { x, y, width, height }: Box) =>
    x >= group.x && y >= group.y && x + width <= group.x + group.width && y + height <= group.y + group.height;

/** Lo que está entero dentro de un grupo. */
const inside = <N extends CanvasNode>(group: AppNote, nodes: N[]) =>
    nodes.filter((n) => n.id !== group.id && holds(boxOf(group), boxOf(n)));

const area = (note: AppNote) => boxOf(note).width * boxOf(note).height;
const smallestFirst = (notes: AppNote[]) => notes.filter(isGroup).sort((a, b) => area(a) - area(b));

/** Como se le dan a React Flow: los grupos grandes, debajo de los pequeños. */
export const stack = (notes: AppNote[], nodes: AppNode[]): CanvasNode[] => [
    ...smallestFirst(notes).reverse(),
    ...notes.filter((n) => !isGroup(n)),
    ...nodes,
];

/** En qué grupo está cada cosa: el más pequeño que la contiene entera. */
export function groupsOf(notes: AppNote[], nodes: AppNode[]): Map<string, string> {
    const groups = smallestFirst(notes);
    const parents = new Map<string, string>();
    for (const group of groups) {
        for (const { id } of inside<CanvasNode>(group, [...groups, ...nodes])) {
            // Dos grupos iguales se contienen uno al otro: vale el primero.
            if (!parents.has(id) && parents.get(group.id) !== id) parents.set(id, group.id);
        }
    }
    return parents;
}

/**
 * Mover un grupo mueve lo que tiene dentro. Al arrastrarlo es lo que tenía al empezar: lo que va
 * tapando por el camino no se le pega.
 */
export function groupMover() {
    const held = new Map<string, Set<string>>();
    return (before: CanvasNode[], after: CanvasNode[]): CanvasNode[] => {
        const was = new Map(before.map((n) => [n.id, n]));
        const shifts = new Map<string, XYPosition>();
        for (const group of after.filter(isGroup)) {
            const old = was.get(group.id) as AppNote | undefined;
            // Estirarlo por arriba o por la izquierda también cambia su posición.
            if (!old || group.resizing) continue;
            const [x, y] = [group.position.x - old.position.x, group.position.y - old.position.y];
            if (x || y) {
                const members = held.get(group.id) ?? new Set(inside(old, before).map((n) => n.id));
                held.set(group.id, members);
                for (const id of members) shifts.set(id, { x, y });
            }
            if (!group.dragging) held.delete(group.id);
        }
        if (!shifts.size) return after;
        return after.map((node) => {
            const shift = shifts.get(node.id);
            // Lo que también está elegido ya se mueve solo.
            if (!shift || was.get(node.id)?.position !== node.position) return node;
            return { ...node, position: { x: node.position.x + shift.x, y: node.position.y + shift.y } };
        });
    };
}

/**
 * Después de recolocar los nodos, cada grupo vuelve a rodear a los suyos y se lleva sus notas. Una
 * nota suelta solo se aparta si ahora tapa algo que antes no tapaba.
 */
export function regroup(notes: AppNote[], before: AppNode[], after: AppNode[]): AppNote[] {
    const now = new Map<string, CanvasNode>([...notes, ...after].map((n) => [n.id, n]));
    const groups = smallestFirst(notes);
    const texts = notes.filter((n) => !isGroup(n));
    const carried = new Set<string>();
    for (const group of groups) {
        const members = inside<CanvasNode>(group, [...before, ...groups]);
        const moved = members.map((n) => now.get(n.id)!);
        if (moved.every(({ position: { x, y } }, i) => x === members[i].position.x && y === members[i].position.y))
            continue;
        const [old, next] = [frameOf(members.map(boxOf)), frameOf(moved.map(boxOf))];
        const own = inside(group, texts).filter((n) => !carried.has(n.id));
        for (const note of own) {
            carried.add(note.id);
            const position = { x: note.position.x + next.x - old.x, y: note.position.y + next.y - old.y };
            now.set(note.id, { ...note, position });
        }
        const { x, y, width, height } = frameOf([...moved, ...own.map((n) => now.get(n.id)!)].map(boxOf));
        now.set(group.id, { ...group, position: { x, y }, width, height, measured: undefined });
    }
    const loose = texts.filter((n) => !carried.has(n.id) && !groups.some((g) => holds(boxOf(g), boxOf(n))));
    for (const note of loose) {
        const box = boxOf(note);
        if (freeSpot(box, [...before, ...groups].map(boxOf)) !== box) continue;
        const { x, y } = freeSpot(box, [...after, ...groups.map((g) => now.get(g.id)!)].map(boxOf));
        if (y !== box.y) now.set(note.id, { ...note, position: { x, y } });
    }
    return notes.map((n) => now.get(n.id) as AppNote);
}
