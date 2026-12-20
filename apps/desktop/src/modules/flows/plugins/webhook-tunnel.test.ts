import { describe, expect, it } from 'vitest';
import { publicAddress } from './webhook-tunnel';

describe('publicAddress', () => {
    it('une la dirección del túnel con la ruta del webhook', () => {
        expect(publicAddress(' https://abc.ngrok-free.app/ ', 't1')).toBe('https://abc.ngrok-free.app/webhook/t1');
        expect(publicAddress('https://x.trycloudflare.com', 't1')).toBe('https://x.trycloudflare.com/webhook/t1');
    });

    it('no inventa una dirección con algo que no lo es', () => {
        expect(publicAddress('', 't1')).toBe('');
        expect(publicAddress('abc.ngrok-free.app', 't1')).toBe('');
        expect(publicAddress('https://abc.ngrok-free.app/webhook/otro', 't1')).toBe('');
    });
});
