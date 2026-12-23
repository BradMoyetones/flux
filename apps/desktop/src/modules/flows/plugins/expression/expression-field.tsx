import { useDeferredValue, useMemo, useRef, useState, type ReactNode } from 'react';
import type { EditorView } from '@codemirror/view';
import { AlignLeft, Braces, ChevronDown, CircleAlert, Clock, FolderOpen, Maximize2 } from 'lucide-react';
import { api, type NodeField } from '@flux/api';
import { cn } from 'cn';
import { Button } from '@flux/ui/button';
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from '@flux/ui/dialog';
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from '@flux/ui/dropdown-menu';
import { Label } from '@flux/ui/label';
import { Popover, PopoverContent, PopoverTrigger } from '@flux/ui/popover';
import { ScrollArea } from '@flux/ui/scroll-area';
import { escapeEditor } from '@/components/code-view';
import { formatJsonText, isJsonText } from '../../core/json-text';
import { DataTree } from './data-tree';
import { ExpressionEditor } from './expression-editor';
import { preview, type ExpressionScope, type Preview } from './scope';
import { useExpressionScope } from './use-expression-scope';

/** La caja con la forma de un `Input`. */
const BOX =
    'rounded-md border border-input bg-transparent text-sm transition-colors dark:bg-input/30 focus-within:border-ring focus-within:ring-3 focus-within:ring-ring/50';

/** Los números de línea van sobre el fondo de la caja: el texto largo baja de línea, no pasa por debajo. */
const CODE = '[--code-bg:transparent]';

const INVALID = 'border-destructive ring-3 ring-destructive/20';

function insert(view: EditorView | null, expression: string) {
    if (!view) return;
    view.dispatch(view.state.replaceSelection(expression));
    view.focus();
}

/** Un valor de una línea que acepta `{{ }}`, para las filas de nombre y valor. */
export function ExpressionInput({
    id,
    value,
    onChange,
    placeholder,
    label,
    invalid = false,
    className,
}: {
    id?: string;
    value: string;
    onChange: (value: string) => void;
    placeholder?: string;
    label: string;
    invalid?: boolean;
    className?: string;
}) {
    const scope = useExpressionScope();
    const current = useRef(scope);
    current.current = scope;
    return (
        <ExpressionEditor
            id={id}
            value={value}
            onChange={onChange}
            scope={() => current.current}
            placeholder={placeholder}
            label={label}
            className={cn(BOX, 'min-w-0 flex-1 font-mono text-xs', invalid && INVALID, className)}
        />
    );
}

/**
 * Un campo que acepta `{{ }}`: sugiere los datos de los nodos anteriores al escribir `{{`, muestra lo
 * que valdrá con su último resultado y se puede ampliar o rellenar desde la lista de datos.
 */
export function ExpressionField({
    id,
    label,
    value,
    onChange,
    multiline = false,
    lang,
    placeholder,
    browse = null,
    suggestions = [],
    invalid = false,
    help,
}: {
    id: string;
    label: string;
    value: string;
    onChange: (value: string) => void;
    multiline?: boolean;
    /** Se edita como código de ese lenguaje. Con `json` dice además si es válido y lo ordena. */
    lang?: string;
    placeholder?: string;
    /** Rutas del equipo: se pueden elegir con el diálogo del sistema. */
    browse?: NodeField['browse'];
    /** Valores habituales, para elegir uno en vez de escribirlo. */
    suggestions?: string[];
    /** Obligatorio y vacío al querer probar el nodo. */
    invalid?: boolean;
    help?: ReactNode;
}) {
    const scope = useExpressionScope();
    const current = useRef(scope);
    current.current = scope;
    const view = useRef<EditorView | null>(null);
    const [wide, setWide] = useState(false);
    const [picking, setPicking] = useState(false);
    // Revisar un texto largo no puede frenar a quien lo escribe.
    const settled = useDeferredValue(value);
    const result = useMemo(() => preview(settled, scope), [settled, scope]);
    const json = lang === 'json';
    const valid = useMemo(() => json && !!settled.trim() && isJsonText(settled), [json, settled]);
    const tall = multiline || json;

    return (
        <div className="space-y-1" aria-invalid={invalid || undefined}>
            <div className="flex min-h-6 flex-wrap items-center justify-between gap-x-2">
                <Label htmlFor={id} className="text-[13px] font-normal text-muted-foreground">
                    <span className="whitespace-nowrap">
                        {label}
                        {json && !!value.trim() && <JsonState label={label} valid={valid} />}
                    </span>
                </Label>
                <div className="ml-auto flex items-center">
                    {valid && <FormatButton onFormat={() => onChange(formatJsonText(value) ?? value)} />}
                    {!!suggestions.length && <SuggestionsButton values={suggestions} onPick={onChange} />}
                    {browse && <BrowseButton kind={browse} value={value} onChange={onChange} />}
                    <Popover open={picking} onOpenChange={setPicking}>
                        <PopoverTrigger asChild>
                            <Button variant="ghost" size="sm" className="h-6 px-1.5 text-xs text-muted-foreground">
                                <Braces />
                                Datos
                            </Button>
                        </PopoverTrigger>
                        <PopoverContent align="end" className="w-72 p-1">
                            <ScrollArea className="max-h-72 [&_[data-slot=scroll-area-viewport]]:max-h-72">
                                <DataTree
                                    scope={scope}
                                    onPick={(expression) => {
                                        setPicking(false);
                                        insert(view.current, expression);
                                    }}
                                />
                            </ScrollArea>
                        </PopoverContent>
                    </Popover>
                    {tall && (
                        <Button
                            variant="ghost"
                            size="sm"
                            className="h-6 px-1.5 text-xs text-muted-foreground"
                            onClick={() => setWide(true)}
                        >
                            <Maximize2 />
                            Ampliar
                        </Button>
                    )}
                </div>
            </div>
            {/* Abierto el grande, el pequeño se quita: dos editores del mismo texto se pisarían el cursor. */}
            {!wide && (
                <ExpressionEditor
                    id={id}
                    value={value}
                    onChange={onChange}
                    scope={() => current.current}
                    multiline={multiline}
                    lang={lang}
                    placeholder={placeholder}
                    label={label}
                    viewRef={view}
                    className={cn(
                        BOX,
                        CODE,
                        tall &&
                            'max-h-60 min-h-16 overflow-y-auto @min-[560px]/form:max-h-[26rem] @min-[560px]/form:min-h-72 [&_.cm-editor]:min-h-16',
                        invalid && INVALID
                    )}
                />
            )}
            <PreviewLine result={result} />
            {help}
            <Dialog open={wide} onOpenChange={setWide}>
                <DialogContent
                    className="grid h-[85vh] grid-rows-[auto_minmax(0,1fr)] sm:max-w-5xl"
                    onEscapeKeyDown={escapeEditor}
                >
                    <DialogHeader>
                        <DialogTitle>{label}</DialogTitle>
                        <DialogDescription>
                            Escribe {'{{'} para ver los datos de los nodos anteriores, o arrástralos desde la derecha.
                            Los cambios se guardan mientras escribes.
                        </DialogDescription>
                    </DialogHeader>
                    <WideEditor
                        value={value}
                        onChange={onChange}
                        scope={scope}
                        lang={lang}
                        placeholder={placeholder}
                        label={label}
                        result={result}
                    />
                </DialogContent>
            </Dialog>
        </div>
    );
}

function WideEditor({
    value,
    onChange,
    scope,
    lang,
    placeholder,
    label,
    result,
}: {
    value: string;
    onChange: (value: string) => void;
    scope: ExpressionScope;
    lang?: string;
    placeholder?: string;
    label: string;
    result: Preview | null;
}) {
    const current = useRef(scope);
    current.current = scope;
    const view = useRef<EditorView | null>(null);
    return (
        <div className="grid min-h-0 grid-cols-[minmax(0,1fr)_16rem] gap-3">
            <div className="flex min-h-0 flex-col gap-2">
                <ExpressionEditor
                    value={value}
                    onChange={onChange}
                    scope={() => current.current}
                    multiline
                    lang={lang}
                    placeholder={placeholder}
                    label={label}
                    autoFocus
                    viewRef={view}
                    className={cn(BOX, CODE, 'min-h-0 flex-1 overflow-y-auto [&_.cm-editor]:min-h-full')}
                />
                <PreviewLine result={result} className="max-h-40 overflow-y-auto" />
            </div>
            <ScrollArea className="min-h-0 rounded-md border p-1">
                <DataTree scope={scope} onPick={(expression) => insert(view.current, expression)} />
            </ScrollArea>
        </div>
    );
}

/** Lo que valdrá el campo con el último resultado de cada nodo. */
function PreviewLine({ result, className }: { result: Preview | null; className?: string }) {
    if (!result) return null;
    if (result.kind === 'error') {
        return (
            <p role="alert" className={cn('flex gap-1.5 text-[11px] leading-snug text-destructive', className)}>
                <CircleAlert className="mt-px size-3 shrink-0" />
                {result.text}
            </p>
        );
    }
    if (result.kind === 'pending') {
        return (
            <p className={cn('flex gap-1.5 text-[11px] leading-snug text-muted-foreground', className)}>
                <Clock className="mt-px size-3 shrink-0" />
                {result.text}
            </p>
        );
    }
    return (
        <p
            title={result.text}
            className={cn(
                'line-clamp-3 rounded-sm bg-muted/60 px-1.5 py-0.5 font-mono text-[11px] leading-snug wrap-anywhere whitespace-pre-wrap text-muted-foreground',
                className
            )}
        >
            <span className="font-sans text-muted-foreground/80">Valor: </span>
            {result.text || '(vacío)'}
        </p>
    );
}

/** Al lado del nombre del campo. Si el campo ya se llama JSON, no se repite. */
function JsonState({ label, valid }: { label: string; valid: boolean }) {
    const name = label === 'JSON' ? ' ' : ' · JSON ';
    return valid ? <span>{name}válido</span> : <span className="text-destructive">{name}con un error</span>;
}

function FormatButton({ onFormat }: { onFormat: () => void }) {
    return (
        <Button variant="ghost" size="sm" className="h-6 px-1.5 text-xs text-muted-foreground" onClick={onFormat}>
            <AlignLeft />
            Dar formato
        </Button>
    );
}

function SuggestionsButton({ values, onPick }: { values: string[]; onPick: (value: string) => void }) {
    return (
        <DropdownMenu>
            <DropdownMenuTrigger asChild>
                <Button variant="ghost" size="sm" className="h-6 px-1.5 text-xs text-muted-foreground">
                    <ChevronDown />
                    Habituales
                </Button>
            </DropdownMenuTrigger>
            <DropdownMenuContent align="end" className="w-auto">
                {values.map((value) => (
                    <DropdownMenuItem key={value} onSelect={() => onPick(value)}>
                        {value}
                    </DropdownMenuItem>
                ))}
            </DropdownMenuContent>
        </DropdownMenu>
    );
}

/** Elige con el diálogo del sistema. Varios archivos se añaden, uno por línea, a los que ya había. */
function BrowseButton({
    kind,
    value,
    onChange,
}: {
    kind: NonNullable<NodeField['browse']>;
    value: string;
    onChange: (value: string) => void;
}) {
    const browse = async () => {
        const picked = await api.dialog
            .open({ directory: kind === 'folder', multiple: kind === 'files' })
            .catch((e) => console.error('No se pudo abrir el diálogo:', e));
        if (!picked) return;
        const paths = Array.isArray(picked) ? picked : [picked];
        onChange(kind === 'files' ? [value.trim(), ...paths].filter(Boolean).join('\n') : paths[0]);
    };
    return (
        <Button variant="ghost" size="sm" className="h-6 px-1.5 text-xs text-muted-foreground" onClick={browse}>
            <FolderOpen />
            {kind === 'folder' ? 'Elegir carpeta' : kind === 'files' ? 'Añadir archivos' : 'Elegir archivo'}
        </Button>
    );
}
