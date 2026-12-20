import type { FlowInput, Given } from '@flux/api';
import { plain } from '@/shared/utils/plain';
import type { AppNode } from './flow-document';

/** Los valores de los datos de entrada que guarda un horario. */
export const givenBy = (node: AppNode | undefined) => (node?.data.settings?.inputs ?? {}) as Given;

/** Como `FlowInput::value` en `models/workflow.rs`. */
export const inputValue = (input: FlowInput, given: Given) => given[input.key] ?? input.default;

/** Los números que entiende el motor: los de JSON. */
const NUMBER = /^-?(0|[1-9]\d*)(\.\d+)?(e[+-]?\d+)?$/i;

/** Por qué no vale ese valor, o `undefined` si vale. Una expresión se comprueba al ejecutar. */
export function inputProblem(input: FlowInput, value: unknown): string | undefined {
    const text = String(value ?? '').trim();
    if (input.type !== 'number' || text.includes('{{') || NUMBER.test(text)) return undefined;
    return text ? 'Escribe un número, con punto si lleva decimales' : 'Falta un número';
}

/** Una clave que se puede escribir dentro de una expresión. */
export const toInputKey = (text: string) => plain(text.trim()).replace(/[^a-z0-9_]/g, '_');

export function freeInputKey<T extends { key: string }>(inputs: T[]): string {
    const used = new Set(inputs.map((i) => i.key));
    let n = 1;
    while (used.has(`dato_${n}`)) n += 1;
    return `dato_${n}`;
}

/** Los valores que siguen valiendo cuando cambian los datos: ni de uno quitado ni de otro tipo. */
export function keepGiven(given: Given, before: FlowInput[], after: FlowInput[], renamed?: { from: string; to: string }): Given {
    const entries = Object.entries(given).map(([key, value]) => ({
        type: before.find((i) => i.key === key)?.type,
        key: key === renamed?.from ? renamed.to : key,
        value,
    }));
    return Object.fromEntries(
        entries
            .filter(({ key, type }) => after.some((i) => i.key === key && i.type === type))
            .map(({ key, value }) => [key, value])
    );
}
