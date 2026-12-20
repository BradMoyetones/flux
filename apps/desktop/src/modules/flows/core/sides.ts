/** Los lados de un nodo, con los nombres de React Flow y de JSON Canvas. */
export const SIDES = ['top', 'right', 'bottom', 'left'] as const;
export type Side = (typeof SIDES)[number];

export const isSide = (value: unknown): value is Side => SIDES.includes(value as Side);

/** A qué altura del nodo están los puntos de los lados: la de la cabecera. */
export const HEADER_DOT = 28;

/** Soltar aquí una conexión es soltarla en el nodo, sin elegir lado. */
export const ANYWHERE = 'anywhere';

/**
 * El id de un punto de conexión: su lado y, si el nodo tiene varias salidas, cuál. Solo existe en
 * el lienzo; en el flujo, la salida y el lado van cada uno en su campo.
 */
export const handleId = (side: Side, port?: string | null) => (port ? `${port}:${side}` : side);

export function parseHandle(id: string | null | undefined): { port: string | null; side?: Side } {
    const cut = id?.lastIndexOf(':') ?? -1;
    const side = id?.slice(cut + 1);
    return { port: cut > 0 ? id!.slice(0, cut) : null, side: isSide(side) ? side : undefined };
}

export interface Box {
    x: number;
    y: number;
    width: number;
    height: number;
}

/**
 * Los lados con los que la línea da menos rodeo. Un flujo se lee de izquierda a derecha: si el
 * destino cabe a la derecha va por ahí, aunque esté más arriba o más abajo.
 */
export function directSides(from: Box, to: Box): { from: Side; to: Side } {
    if (to.x >= from.x + from.width) return { from: 'right', to: 'left' };
    if (to.y >= from.y + from.height) return { from: 'bottom', to: 'top' };
    if (from.y >= to.y + to.height) return { from: 'top', to: 'bottom' };
    if (from.x >= to.x + to.width) return { from: 'left', to: 'right' };
    return { from: 'right', to: 'left' };
}
