import { describe, expect, it } from 'vitest';
import { PLAIN, asResponse, asText, bytes, canFormat, graphqlErrors, languageOf, pretty, withBase } from './body';

describe('languageOf', () => {
    it('trusts the content type first', () => {
        expect(languageOf('{}', 'text/html; charset=utf-8')).toBe('HTML');
        expect(languageOf('x', 'application/problem+json')).toBe('JSON');
        expect(languageOf('x', 'image/svg+xml')).toBe('XML');
        expect(languageOf('x', 'application/x-yaml')).toBe('YAML');
        expect(languageOf('x', 'text/x-python')).toBe('Python');
    });

    it('falls back to the file name in the URL, ignoring the host', () => {
        expect(languageOf('print(1)', 'text/plain', 'https://raw.example.com/a/main.py?x=1')).toBe('Python');
        expect(languageOf('fn main() {}', 'text/plain', 'https://example.com/src/lib.rs')).toBe('Rust');
        expect(languageOf('FROM node', '', 'https://example.com/Dockerfile')).toBe('Dockerfile');
        expect(languageOf('hola', '', 'https://example.com')).toBe(PLAIN);
    });

    it('sniffs the text last', () => {
        expect(languageOf('  {"a": 1}')).toBe('JSON');
        expect(languageOf('{not json')).toBe(PLAIN);
        expect(languageOf('<!DOCTYPE html><html></html>')).toBe('HTML');
        expect(languageOf('<?xml version="1.0"?><a/>')).toBe('XML');
        expect(languageOf('#!/usr/bin/env python3\nprint(1)')).toBe('Python');
        expect(languageOf('#!/usr/bin/env node\n')).toBe('JavaScript');
        expect(languageOf('#!/bin/bash\necho')).toBe('Shell');
    });
});

describe('pretty', () => {
    it('indents minified markup and JSON', () => {
        expect(pretty('{"a":[1]}', 'JSON')).toBe('{\n  "a": [\n    1\n  ]\n}');
        expect(pretty('<div><p>hola</p></div>', 'HTML')).toBe('<div>\n  <p>hola</p>\n</div>');
    });

    it('leaves broken input and code files as they were', () => {
        expect(pretty('{roto', 'JSON')).toBe('{roto');
        expect(pretty('def f():\n  pass', 'Python')).toBe('def f():\n  pass');
        expect(canFormat('Python')).toBe(false);
    });
});

describe('asText and asResponse', () => {
    it('shows strings as they are and anything else as JSON', () => {
        expect(asText('<p>', 'text/html')).toEqual({ text: '<p>', lang: 'HTML' });
        expect(asText({ a: 1 })).toEqual({ text: '{\n  "a": 1\n}', lang: 'JSON' });
        expect(asText(undefined)).toEqual({ text: 'undefined', lang: 'JSON' });
    });

    it('recognises a response by its shape', () => {
        expect(asResponse({ statusCode: 200, headers: {}, body: '' })).not.toBeNull();
        expect(asResponse({ body: 'x' })).toBeNull();
        expect(asResponse('texto')).toBeNull();
    });

    it('points relative paths at the page they came from', () => {
        expect(withBase('<html><head lang="es"><title>a</title>', 'https://a.co/x?y=1&z="2"')).toBe(
            '<html><head lang="es"><base href="https://a.co/x?y=1&amp;z=&quot;2&quot;"><title>a</title>'
        );
        expect(withBase('<p>hola</p>', 'https://a.co/')).toBe('<base href="https://a.co/"><p>hola</p>');
        expect(withBase('<header>x</header>', 'https://a.co/')).toBe('<base href="https://a.co/"><header>x</header>');
    });

    it('measures bytes, not characters', () => {
        expect(bytes('ñ')).toBe('2 B');
        expect(bytes('a'.repeat(2048))).toBe('2 KB');
    });
});

describe('graphqlErrors', () => {
    const response = (body: unknown, accept = '*/*') => ({
        headers: {},
        body,
        request: { method: 'POST', url: '', headers: { accept } },
    });

    it('dice qué falló y dónde, aunque lleguen datos', () => {
        const errors = [{ message: 'Sin permiso', path: ['pedidos', 1], extensions: { code: 'FORBIDDEN' } }];
        const expected = [{ message: 'Sin permiso', path: 'pedidos.1', code: 'FORBIDDEN' }];
        expect(graphqlErrors(response({ data: null, errors }))).toEqual(expected);
        expect(graphqlErrors(response({ errors }, 'application/graphql-response+json'))).toEqual(expected);
    });

    it('no confunde los errores de otras API', () => {
        expect(graphqlErrors(response({ errors: [{ message: 'x' }] }))).toEqual([]);
        expect(graphqlErrors(response({ data: 1, errors: [{ title: 'x' }] }))).toEqual([]);
        expect(graphqlErrors(response({ data: 1, errors: { email: ['x'] } }))).toEqual([]);
        expect(graphqlErrors(response('texto'))).toEqual([]);
    });
});
