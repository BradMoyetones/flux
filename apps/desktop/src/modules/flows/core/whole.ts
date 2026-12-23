/** Como `shorten` en `engine/context.rs`: así acaba lo que se recorta para enseñarlo. */
const SHORTENED = /… \(recortado: \d+ caracteres en total\)$/;

/** ¿Es un resultado que llegó recortado, o tiene dentro algo recortado? Entero lo da `api.runs.whole`. */
export function isCut(value: unknown): boolean {
    if (typeof value === 'string') return SHORTENED.test(value);
    return !!value && typeof value === 'object' && Object.values(value).some(isCut);
}

interface Data {
    input?: unknown;
    output?: unknown;
}

/** Lo que se enseña de un nodo con lo recortado en su lugar, entero. `null`: ya no se conserva. */
export function completed<T extends Data>(data: T, whole: Data | null): T {
    return { ...data, input: whole?.input ?? data.input, output: whole?.output ?? data.output };
}
