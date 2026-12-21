/**
 * Por qué no contestó el modelo, dicho para la persona y con lo que puede hacer. Igual para
 * todos los proveedores: cada uno lo cuenta a su manera y en inglés.
 */

export type FailureKind =
    /** Saturado o caído. */
    | 'busy'
    /** Demasiadas peticiones seguidas: se libera en segundos. */
    | 'limit'
    /** Se acabó el cupo del día o del plan. */
    | 'quota'
    /** Hace falta saldo, o ese modelo no entra en el nivel gratis. */
    | 'paid'
    | 'key'
    /** El modelo no existe o ya no se ofrece. */
    | 'model'
    /** El modelo no sabe usar herramientas. */
    | 'tools'
    /** La conversación no cabe. */
    | 'long'
    | 'network'
    | 'other';

interface Explanation {
    title: string;
    advice: string;
}

const EXPLAIN: Record<FailureKind, Explanation> = {
    busy: {
        title: 'El modelo está saturado',
        advice: 'Es cosa del proveedor y suele durar unos minutos. Vuelve a intentarlo o sigue con otro modelo.',
    },
    limit: {
        title: 'Demasiadas peticiones seguidas',
        advice: 'Tu nivel permite pocas por minuto, y cada paso del asistente es una.',
    },
    quota: {
        title: 'Se acabó el cupo de este modelo',
        advice: 'Cada modelo tiene el suyo: puedes seguir con otro.',
    },
    paid: {
        title: 'Este modelo necesita saldo',
        advice: 'No entra en el nivel gratis de tu cuenta, o se acabó el saldo. Elige otro modelo o revisa tu cuenta con el proveedor.',
    },
    key: {
        title: 'El proveedor no aceptó la clave',
        advice: 'Puede estar mal copiada, caducada o sin permiso para este modelo. Revísala en Ajustes › IA.',
    },
    model: {
        title: 'Este modelo ya no está disponible',
        advice: 'El proveedor no lo encuentra con tu cuenta. Elige otro.',
    },
    tools: {
        title: 'Este modelo no sabe usar herramientas',
        advice: 'El asistente las necesita para ver y cambiar el flujo. Elige otro modelo.',
    },
    long: {
        title: 'La conversación ya no cabe en el modelo',
        advice: 'Empieza otra: tu flujo sigue como está.',
    },
    network: {
        title: 'No se pudo conectar',
        advice: 'Revisa tu conexión o, si el modelo corre en tu equipo, que su servidor esté abierto.',
    },
    other: { title: 'El modelo no pudo responder', advice: 'Vuelve a intentarlo o prueba con otro modelo.' },
};

/** Las que se arreglan solas esperando un poco. */
const PASSING: FailureKind[] = ['busy', 'limit', 'network'];

export class ModelError extends Error {
    readonly title: string;
    readonly advice: string;

    constructor(
        readonly kind: FailureKind,
        /** Lo que dijo el proveedor, tal cual. */
        readonly detail = '',
        /** Segundos que pide esperar. */
        readonly retryIn?: number
    ) {
        const { title, advice } = EXPLAIN[kind];
        super(`${title}. ${advice}`);
        this.title = title;
        this.advice = kind === 'quota' && retryIn ? `Se renueva en ${duration(retryIn)}. ${advice}` : advice;
    }

    get passing() {
        return PASSING.includes(this.kind);
    }
}

/** Más que esto no es un tropiezo: es que se acabó el cupo. */
const SOON = 120;

export function providerError(status: number, body: string, retryAfter?: string | null): ModelError {
    const detail = messageOf(body);
    const retryIn = Number(retryAfter) || waitIn(detail);
    return new ModelError(kindOf(status, detail, retryIn), detail, retryIn);
}

function kindOf(status: number, detail: string, retryIn: number | undefined): FailureKind {
    const says = (pattern: RegExp) => pattern.test(detail);
    if (says(/(support|with) tool (use|calling)|support tools/i)) return 'tools';
    if (status === 402 || says(/credit balance|insufficient (credits|balance|funds)/i)) return 'paid';
    // Gemini contesta 400 a una key que no existe.
    if (status === 401 || status === 403 || says(/api key not (valid|found)|invalid api key/i)) return 'key';
    if (status === 429) {
        // Un cupo de cero no se renueva: el modelo no entra en ese nivel.
        if (says(/limit: 0\b/)) return 'paid';
        return says(/per[ -]day|daily/i) || (retryIn ?? 0) > SOON ? 'quota' : 'limit';
    }
    if (status === 404) return 'model';
    if (status === 413 || says(/context (length|window)|too long|too many (input )?tokens|maximum.*tokens/i))
        return 'long';
    if (status >= 500 || status === 408) return 'busy';
    return 'other';
}

function messageOf(body: string): string {
    try {
        const parsed = JSON.parse(body);
        const error = (Array.isArray(parsed) ? parsed[0] : parsed)?.error;
        return (typeof error === 'string' ? error : error?.message) ?? body.slice(0, 300);
    } catch {
        return body.slice(0, 300);
    }
}

/** «Please retry in 15h28m27.4s», como lo dice Gemini. */
function waitIn(detail: string): number | undefined {
    const [, h, m, s] = /retry in (?:(\d+)h)?(?:(\d+)m(?!s))?(?:([\d.]+)s)?/i.exec(detail) ?? [];
    const seconds = Number(h ?? 0) * 3600 + Number(m ?? 0) * 60 + Number(s ?? 0);
    return seconds ? Math.ceil(seconds) : undefined;
}

function duration(seconds: number): string {
    if (seconds < 90) return `${seconds} s`;
    const minutes = Math.round(seconds / 60);
    if (minutes < 90) return `${minutes} min`;
    return `${Math.round(minutes / 60)} h`;
}
