import { describe, expect, it } from 'vitest';
import { formatJsonText, isJsonText } from './json-text';
import { joinUrl, splitUrl } from './request-url';
import { fitsInLines, fromLines, toLines } from './rows';

const row = (key: string, value: string, more = {}) => ({ key, value, enabled: true, ...more });

describe('dirección y parámetros', () => {
    it('ida y vuelta, sin tocar lo que no es clave=valor ni las {{ }}', () => {
        for (const text of [
            'https://a.test/x?a=1&b=dos palabras',
            'https://a.test/x?wsdl&a={{n.f("?&=#")}}#pie',
            '{{vars.BASE}}/x?a=1%262&b=100%25',
            'https://a.test',
        ]) {
            const { url, queryParams } = splitUrl(text, [], true);
            expect(joinUrl(url, queryParams, true)).toBe(text);
        }
    });

    it('lee lo codificado y conserva las filas apagadas y las descripciones', () => {
        const before = [row('q', 'viejo', { description: 'Texto' }), row('p', '2', { enabled: false })];
        expect(splitUrl('https://a.test?q=a+b%C3%B1%26&z=%zz', before, true)).toEqual({
            url: 'https://a.test',
            queryParams: [row('q', 'a bñ&', { description: 'Texto' }), row('z', '%zz'), before[1]],
        });
    });

    it('sin codificar, los valores van tal cual', () => {
        expect(splitUrl('https://a.test?q=a%20b', [], false).queryParams).toEqual([row('q', 'a%20b')]);
        expect(joinUrl('https://a.test', [row('q', 'a%20b')], false)).toBe('https://a.test?q=a%20b');
    });

    it('sin parámetros encendidos queda la dirección', () => {
        expect(joinUrl('https://a.test', [row('', 'x'), row('p', '2', { enabled: false })], true)).toBe(
            'https://a.test'
        );
        expect(splitUrl('https://a.test', [row('a', '1')], true)).toEqual({ url: 'https://a.test', queryParams: [] });
    });
});

describe('filas en bloque', () => {
    const rows = [row('ns:nota', 'a: b', { description: 'D' }), row('f', '/tmp/a', { file: true, enabled: false })];

    it('sin cambios queda igual, y al editar una línea conserva lo que no se ve', () => {
        expect(toLines(rows)).toBe('ns:nota: a: b\n// f: /tmp/a');
        expect(fromLines(toLines(rows), rows)).toEqual(rows);
        expect(fromLines('f: /tmp/b\n\nnueva', rows)).toEqual([row('f', '/tmp/b', { file: true }), row('nueva', '')]);
    });

    it('una fila con saltos de línea no cabe', () => {
        expect([fitsInLines(rows), fitsInLines([row('a', 'b\nc')])]).toEqual([true, false]);
    });
});

describe('JSON con {{ }}', () => {
    const text = '{"a":{{n.total}},"b":"hola {{n["x"]}}","c":[1,2],"id":12345678901234567890}';

    it('se reconoce y se ordena sin tocar los datos', () => {
        expect(formatJsonText(text)).toBe(
            '{\n  "a": {{n.total}},\n  "b": "hola {{n["x"]}}",\n  "c": [1, 2],\n  "id": 12345678901234567890\n}'
        );
        expect([isJsonText('{"a": }'), isJsonText('{{n.body}}'), formatJsonText('{a}')]).toEqual([false, true, null]);
    });
});
