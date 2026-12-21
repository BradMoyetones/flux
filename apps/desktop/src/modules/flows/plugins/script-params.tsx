import { useEffect, useState } from 'react';
import { Plus } from 'lucide-react';
import { api, type KeyValueRow, type ScriptParam } from '@flux/api';
import { Badge } from '@flux/ui/badge';
import { Button } from '@flux/ui/button';
import type { CustomFieldProps } from './config-form';

const KINDS: Record<string, string> = {
    text: 'texto',
    number: 'número',
    integer: 'entero',
    boolean: 'true/false',
    object: 'objeto JSON',
    list: 'lista JSON',
    any: 'cualquiera',
};

/** Lo que pide `main`, leído del código mientras se escribe, frente a lo que hay en «Datos que recibe». */
export function ScriptParamsField({ config, onChange }: CustomFieldProps) {
    const language = String(config.language ?? 'python');
    const code = String(config.code ?? '');
    const rows = Array.isArray(config.args) ? (config.args as KeyValueRow[]) : [];
    const [found, setFound] = useState<{ params: ScriptParam[] } | { error: string } | null>(null);

    useEffect(() => {
        let current = true;
        // Espera a que se deje de escribir: leer `main` a cada tecla daría errores a medio escribir.
        const timer = setTimeout(
            () =>
                api.scripts
                    .params(language, code)
                    .then((params) => current && setFound({ params }))
                    .catch((e) => current && setFound({ error: String(e) })),
            400
        );
        return () => {
            current = false;
            clearTimeout(timer);
        };
    }, [language, code]);

    if (!found || !code.trim()) return null;
    if ('error' in found) return <p className="text-xs text-amber-600 dark:text-amber-400">{found.error}</p>;
    if (!found.params.length) return <p className="text-xs text-muted-foreground">main no recibe datos.</p>;

    const given = new Set(rows.filter((r) => r.enabled !== false).map((r) => r.key));
    const missing = found.params.filter((p) => !given.has(p.name));
    const extra = [...given].filter((key) => key && !found.params.some((p) => p.name === key));
    const add = () => onChange({ args: [...rows, ...missing.map((p) => ({ key: p.name, value: '', enabled: true }))] });

    return (
        <div className="flex flex-col items-start gap-1.5">
            <div className="flex flex-wrap gap-1">
                {found.params.map((p) => (
                    <Badge
                        key={p.name}
                        variant={given.has(p.name) ? 'secondary' : 'outline'}
                        title={p.default ? `Si no llega, vale ${p.default}` : undefined}
                        className="font-normal"
                    >
                        <span className="font-mono">{p.name}</span>
                        <span className="text-muted-foreground">
                            {KINDS[p.kind] ?? p.kind}
                            {p.required ? '' : ', opcional'}
                        </span>
                    </Badge>
                ))}
            </div>
            {extra.length > 0 && (
                <p className="text-xs text-amber-600 dark:text-amber-400">
                    main no recibe {extra.map((k) => `«${k}»`).join(', ')}: quítalo o añádelo a main.
                </p>
            )}
            {missing.length > 0 && (
                <Button variant="outline" size="sm" onClick={add}>
                    <Plus />
                    Añadir {missing.length === 1 ? `«${missing[0].name}»` : `los ${missing.length} que faltan`}
                </Button>
            )}
        </div>
    );
}
