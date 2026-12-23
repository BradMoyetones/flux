import type { KeyValueRow } from '@flux/api';
import { isUsed } from '../../core/rows';

type Config = Record<string, unknown>;

/** Los que solo leen: no llevan cuerpo, salvo que se pida. Los mismos que `READS` en `plugins/http/plugin.rs`. */
export const READS = ['GET', 'HEAD', 'OPTIONS'];

/** Una consulta GraphQL que se lee va en la dirección, no en el cuerpo. */
export const sendsBody = (config: Config) =>
    config.bodyType !== 'none' &&
    ((config.sendBody === true && config.bodyType !== 'graphql') || !READS.includes(String(config.method).trim()));

export interface AutomaticHeader {
    name: string;
    value: string;
    /** La pestaña que la pone. Sin ella, la pone Flux. */
    from?: 'Autenticación' | 'Cuerpo' | 'Cookies';
    /** El campo que la apaga, si se puede. */
    toggle?: 'sendUserAgent' | 'sendAcceptEncoding';
    /** `off`: apagada. `own`: la persona escribió la suya. */
    state: 'sent' | 'off' | 'own';
}

const BODY_TYPES: Record<string, string> = {
    json: 'application/json',
    graphql: 'application/json',
    form: 'application/x-www-form-urlencoded',
    multipart: 'multipart/form-data; boundary=…',
};

/** Una clave escrita en el flujo no se enseña; el nombre de una variable, sí. */
const secret = (value: unknown) => (String(value ?? '').includes('{{') ? String(value) : value ? '••••' : '…');

/** Las cabeceras que se envían sin escribirlas. `config` lleva todos los campos con su valor. */
export function automaticHeaders(config: Config, agent: string): AutomaticHeader[] {
    const written = (config.headers as KeyValueRow[]).filter(isUsed);
    const has = (name: string) => written.some((h) => h.key.trim().toLowerCase() === name.toLowerCase());
    const list: AutomaticHeader[] = [];
    const add = (name: string, value: string, more: Pick<AutomaticHeader, 'from' | 'toggle'>, wins = false) => {
        const off = more.toggle && config[more.toggle] === false;
        list.push({ name, value, ...more, state: has(name) && !wins ? 'own' : off ? 'off' : 'sent' });
    };

    // La de Autenticación manda sobre la escrita a mano.
    if (config.authType === 'bearer')
        add('Authorization', `Bearer ${secret(config.token)}`, { from: 'Autenticación' }, true);
    if (config.authType === 'oauth2')
        add('Authorization', `Bearer (de «${config.oauthAccess || '…'}»)`, { from: 'Autenticación' }, true);
    if (config.authType === 'basic') add('Authorization', 'Basic ••••', { from: 'Autenticación' }, true);
    if (config.authType === 'digest')
        add('Authorization', 'Digest (al responder al servidor)', { from: 'Autenticación' }, true);
    if (config.authType === 'apiKey' && config.apiKeyIn !== 'query') {
        add(String(config.apiKeyName || 'X-API-Key'), secret(config.apiKeyValue), { from: 'Autenticación' }, true);
    }
    if (sendsBody(config)) {
        const kind = String(config.bodyType);
        const typed = String(config.contentType ?? '').trim();
        const value = BODY_TYPES[kind] ?? (typed || (kind === 'binary' ? 'según el archivo' : 'text/plain'));
        // El límite entre las partes de un multipart solo lo sabe Flux.
        add('Content-Type', value, { from: 'Cuerpo' }, kind === 'multipart');
    }
    const cookies = (config.cookies as KeyValueRow[]).filter(isUsed);
    if (cookies.length) {
        // Las escritas en una cabecera se envían también.
        add('Cookie', cookies.map((c) => `${c.key}=${c.value}`).join('; '), { from: 'Cookies' }, true);
    } else if (config.persistCookies !== false) {
        add('Cookie', 'las de la sesión', { from: 'Cookies' });
    }
    add('User-Agent', agent, { toggle: 'sendUserAgent' });
    if (config.bodyType === 'graphql') {
        add('Accept', 'application/graphql-response+json, application/json;q=0.9', { from: 'Cuerpo' });
    } else add('Accept', '*/*', {});
    add('Accept-Encoding', has('Range') ? 'identity' : 'gzip, deflate, br', { toggle: 'sendAcceptEncoding' });
    return list;
}
