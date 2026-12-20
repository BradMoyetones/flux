import { describe, expect, it } from 'vitest';
import { providerError } from './errors';

const kind = (status: number, message: string) => providerError(status, JSON.stringify({ error: { message } })).kind;

describe('por qué no contestó el modelo', () => {
    it('distingue lo que se arregla esperando de lo que no', () => {
        // Respuestas reales de Gemini, OpenRouter y Anthropic.
        expect(
            providerError(503, '[{"error":{"message":"This model is currently experiencing high demand."}}]')
        ).toMatchObject({
            kind: 'busy',
            detail: 'This model is currently experiencing high demand.',
            passing: true,
        });
        expect(kind(429, 'Quota exceeded for metric: requests per minute, limit: 5. Please retry in 23.5s.')).toBe(
            'limit'
        );
        expect(kind(429, 'Generate content requests per day limit exceeded, limit: 20. Please retry in 41s.')).toBe(
            'quota'
        );
        expect(kind(429, 'Rate limit exceeded: free-models-per-day')).toBe('quota');
        expect(kind(429, 'requests per day, limit: 0, model: gemini-4-carbon')).toBe('paid');
        expect(kind(400, 'Your credit balance is too low to access the Anthropic API.')).toBe('paid');
        expect(kind(400, 'API key not valid. Please pass a valid API key.')).toBe('key');
        expect(kind(404, 'No endpoints found that support tool use')).toBe('tools');
        expect(kind(404, 'models/x is not found')).toBe('model');
        expect(kind(400, 'prompt is too long: 210000 tokens > 200000 maximum')).toBe('long');
    });

    it('cuenta cuánto falta, lo diga la cabecera o el texto', () => {
        expect(providerError(429, 'per day. Please retry in 15h28m27.4s.').retryIn).toBe(55708);
        expect(providerError(429, 'per day. Please retry in 15h28m27.4s.').advice).toContain('Se renueva en 15 h');
        expect(providerError(429, 'slow down', '7').retryIn).toBe(7);
        expect(providerError(429, 'Please retry in 800ms').retryIn).toBeUndefined();
    });
});
