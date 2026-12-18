/** Lo que respondió el proveedor cuando falla, dicho para la persona. Igual para todos. */
export function providerError(status: number, body: string): Error {
    let message = body.slice(0, 300);
    try {
        const parsed = JSON.parse(body) as { error?: { message?: string } | string } | { error?: unknown }[];
        const error = Array.isArray(parsed) ? parsed[0]?.error : parsed.error;
        message = (typeof error === 'string' ? error : (error as { message?: string })?.message) ?? message;
    } catch {
        /* no era JSON */
    }
    return new Error(`${explain(status)} ${message}`.trim());
}

function explain(status: number): string {
    if (status === 401 || status === 403) return `La key no es válida o no tiene permiso (${status}). Revísala en Ajustes › IA.`;
    if (status === 429) return 'Demasiadas peticiones o sin saldo (429).';
    if (status === 503 || status === 529) return `El proveedor está saturado (${status}). Prueba otra vez en un momento.`;
    return `El proveedor respondió ${status}.`;
}
