const COLORS: Record<string, string> = {
    GET: 'text-success',
    HEAD: 'text-success',
    OPTIONS: 'text-success',
    POST: 'text-warning',
    PUT: 'text-primary',
    PATCH: 'text-primary',
    DELETE: 'text-destructive',
};

/** Leer, crear, cambiar y borrar se distinguen de un vistazo. */
export const methodColor = (method: string) => COLORS[method] ?? '';
