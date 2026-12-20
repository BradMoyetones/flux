export interface GoogleClient {
    id: string;
    secret: string;
}

/** El cliente que hay en el archivo que se descarga de Google Cloud. */
export function readClientFile(text: string): GoogleClient {
    let file: Record<string, { client_id?: string; client_secret?: string } | undefined> | null = null;
    try {
        file = JSON.parse(text);
    } catch {
        // Se explica abajo, igual que un JSON de otra cosa.
    }
    if (file?.web) throw new Error('Ese cliente es para una página web. Crea uno de tipo «App de escritorio».');
    const { client_id: id, client_secret: secret } = file?.installed ?? {};
    if (!id || !secret) throw new Error('Ese archivo no es el de un cliente de Google Cloud.');
    return { id, secret };
}
