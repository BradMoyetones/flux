import { describe, expect, it } from 'vitest';
import { automaticHeaders, sendsBody } from './automatic-headers';

const base = {
    method: 'POST',
    headers: [],
    cookies: [],
    authType: 'none',
    bodyType: 'none',
    persistCookies: true,
    sendUserAgent: true,
    sendAcceptEncoding: true,
};
const row = (key: string, value: string) => ({ key, value, enabled: true });
const shown = (config: object) =>
    automaticHeaders({ ...base, ...config }, 'Flux/1').map(
        (h) => `${h.name}: ${h.value}${h.state === 'sent' ? '' : ` (${h.state})`}`
    );

describe('cabeceras automáticas', () => {
    it('son las que envía el motor con esa configuración', () => {
        expect(shown({})).toEqual([
            'Cookie: las de la sesión',
            'User-Agent: Flux/1',
            'Accept: */*',
            'Accept-Encoding: gzip, deflate, br',
        ]);
        expect(
            shown({
                authType: 'bearer',
                token: 'clave',
                bodyType: 'json',
                cookies: [row('a', '1')],
                sendUserAgent: false,
                headers: [row('accept', 'x'), row('authorization', 'y'), row('content-type', 'z')],
            })
        ).toEqual([
            'Authorization: Bearer ••••',
            'Content-Type: application/json (own)',
            'Cookie: a=1',
            'User-Agent: Flux/1 (off)',
            'Accept: */* (own)',
            'Accept-Encoding: gzip, deflate, br',
        ]);
    });

    it('un token de OAuth solo dice de qué acceso sale', () => {
        const oauth = { authType: 'oauth2', oauthAccess: 'CRM', headers: [row('Authorization', 'mía')] };
        expect(shown(oauth)).toContain('Authorization: Bearer (de «CRM»)');
    });

    it('con GET el cuerpo solo cuenta si se pide', () => {
        const get = { ...base, method: 'GET', bodyType: 'json' };
        expect([
            sendsBody(get),
            sendsBody({ ...get, sendBody: true }),
            sendsBody({ ...get, method: 'PROPFIND' }),
        ]).toEqual([false, true, true]);
    });

    it('una consulta GraphQL dice qué respuesta entiende, y al leer no lleva cuerpo', () => {
        const graphql = { bodyType: 'graphql', sendBody: true };
        const accept = 'Accept: application/graphql-response+json, application/json;q=0.9';
        expect(shown(graphql)).toEqual(expect.arrayContaining(['Content-Type: application/json', accept]));
        const read = shown({ ...graphql, method: 'GET' });
        expect(read).toContain(accept);
        expect(read.join()).not.toContain('Content-Type');
    });
});
