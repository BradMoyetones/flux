import { memo, useState, type KeyboardEvent } from 'react';
import { NodeResizer, NodeToolbar, type NodeProps } from '@xyflow/react';
import { Pencil, Trash2 } from 'lucide-react';
import { cn } from 'cn';
import { Button } from '@flux/ui/button';
import { Separator } from '@flux/ui/separator';
import { Markdown } from '@/components/markdown';
import { Tip } from '@/components/tip';
import { shortcutText } from '@/shared/shortcuts';
import { NOTE_COLORS, noteColor, type AppNote } from '../../core/notes';
import { useFlowStoreApi } from '../../core/use-flow-store';

/** El color de la nota mezclado con el del tema: se lee igual en claro que en oscuro. */
const tint = (color: string, percent: number, over: string) =>
    `color-mix(in srgb, ${noteColor(color)} ${percent}%, ${over})`;

/** Escribir no arrastra la nota ni mueve el lienzo. */
const WRITING = 'nodrag nopan nowheel bg-transparent outline-none placeholder:text-muted-foreground';

/** El texto se guarda según se escribe: guardar el flujo a mitad de una nota no pierde nada. */
function useNote({ id, data, selected }: NodeProps<AppNote>) {
    const flow = useFlowStoreApi();
    // Recién creada se empieza a escribir sin más clics.
    const [editing, setEditing] = useState(selected && !data.text);
    return {
        editing,
        edit: () => setEditing(true),
        field: {
            autoFocus: true,
            value: data.text,
            onChange: (e: { target: { value: string } }) => flow.getState().updateNote(id, { text: e.target.value }),
            onBlur: () => setEditing(false),
            onKeyDown: (e: KeyboardEvent<HTMLElement>) => e.key === 'Escape' && e.currentTarget.blur(),
        },
    };
}

/** Un texto suelto en el lienzo, para explicar el flujo. */
export const NoteNode = memo((props: NodeProps<AppNote>) => {
    const { data, selected } = props;
    const { editing, edit, field } = useNote(props);
    return (
        <>
            <Tools {...props} onEdit={edit} />
            <Resizer {...props} minWidth={120} minHeight={56} />
            <div
                className={cn(
                    'size-full rounded-lg border text-[13px] shadow-sm',
                    selected && 'ring-2 ring-primary/40'
                )}
                style={{
                    backgroundColor: tint(data.color, 16, 'var(--card)'),
                    borderColor: tint(data.color, 45, 'var(--border)'),
                }}
                onDoubleClick={edit}
            >
                {editing ? (
                    <textarea
                        {...field}
                        aria-label="Texto de la nota"
                        placeholder="Escribe algo. Admite **negrita**, listas y enlaces."
                        className={cn('block size-full resize-none p-2.5 leading-relaxed', WRITING)}
                    />
                ) : (
                    <div
                        className={cn(
                            'size-full overflow-auto p-2.5 wrap-anywhere [&_:is(h1,h2,h3,h4)]:mt-0 [&_:is(h1,h2,h3,h4)]:mb-1 [&_:is(h1,h2,h3,h4)]:text-sm [&_:is(h1,h2,h3,h4)]:font-semibold',
                            // Elegida, la rueda mueve su texto; si no, el lienzo.
                            selected && 'nowheel'
                        )}
                    >
                        {data.text ? (
                            <Markdown text={data.text} />
                        ) : (
                            <p className="text-muted-foreground">Doble clic para escribir</p>
                        )}
                    </div>
                )}
            </div>
        </>
    );
});
NoteNode.displayName = 'NoteNode';

/** Un marco alrededor de varios nodos. Moverlo mueve lo que tiene dentro. */
export const GroupNode = memo((props: NodeProps<AppNote>) => {
    const { data, selected } = props;
    const { editing, edit, field } = useNote(props);
    return (
        <>
            <Tools {...props} onEdit={edit} />
            <Resizer {...props} minWidth={160} minHeight={80} />
            <div
                className={cn('size-full rounded-xl border', selected && 'ring-2 ring-primary/40')}
                style={{
                    backgroundColor: tint(data.color, 7, 'transparent'),
                    borderColor: tint(data.color, 45, 'transparent'),
                }}
            >
                <div
                    className="pointer-events-auto flex h-7 items-center rounded-t-xl px-3 text-xs font-medium"
                    style={{ backgroundColor: tint(data.color, 14, 'transparent') }}
                    onDoubleClick={edit}
                >
                    {editing ? (
                        <input
                            {...field}
                            aria-label="Nombre del grupo"
                            placeholder="Nombre del grupo"
                            onKeyDown={(e) => (e.key === 'Enter' ? e.currentTarget.blur() : field.onKeyDown(e))}
                            className={cn('w-full', WRITING)}
                        />
                    ) : (
                        <span className={cn('truncate', !data.text && 'text-muted-foreground')}>
                            {data.text || 'Grupo'}
                        </span>
                    )}
                </div>
            </div>
        </>
    );
});
GroupNode.displayName = 'GroupNode';

/** Por dentro un grupo no recibe el ratón: sus bordes lo tienen que pedir. */
function Resizer({
    selected,
    data,
    minWidth,
    minHeight,
}: NodeProps<AppNote> & { minWidth: number; minHeight: number }) {
    return (
        <NodeResizer
            isVisible={selected}
            minWidth={minWidth}
            minHeight={minHeight}
            color={noteColor(data.color)}
            lineClassName="pointer-events-auto"
            handleClassName="pointer-events-auto !size-2 !rounded-full"
        />
    );
}

/** Lo que se hace con la nota o el grupo elegido. */
function Tools({ id, data, type, onEdit }: NodeProps<AppNote> & { onEdit: () => void }) {
    const flow = useFlowStoreApi();
    const group = type === 'canvas-group';
    const what = group ? 'el grupo' : 'la nota';
    return (
        <NodeToolbar
            className="flex items-center gap-0.5 rounded-md border bg-card p-0.5 shadow-sm"
            // Por defecto hereda la capa del nodo: la de un grupo queda detrás del fondo, que se lleva los clics.
            style={{ zIndex: 1001 }}
        >
            {Object.entries(NOTE_COLORS).map(([color, { label, value }]) => (
                <Button
                    key={color}
                    variant="ghost"
                    size="icon-xs"
                    aria-label={label}
                    aria-pressed={data.color === color}
                    onClick={() => flow.getState().updateNote(id, { color })}
                >
                    <span
                        className={cn(
                            'size-3 rounded-full',
                            data.color === color && 'ring-2 ring-ring ring-offset-2 ring-offset-card'
                        )}
                        style={{ backgroundColor: value }}
                    />
                </Button>
            ))}
            <Separator orientation="vertical" className="mx-0.5 my-1" />
            <Tip text={group ? 'Cambiar el nombre (doble clic)' : 'Escribir (doble clic)'} side="top">
                <Button variant="ghost" size="icon-xs" aria-label={`Escribir en ${what}`} onClick={onEdit}>
                    <Pencil />
                </Button>
            </Tip>
            <Tip text={`Quitar ${what}`} keys={shortcutText('remove')} side="top">
                <Button
                    variant="destructive"
                    size="icon-xs"
                    aria-label={`Quitar ${what}`}
                    onClick={() => flow.getState().removeNote(id)}
                >
                    <Trash2 />
                </Button>
            </Tip>
        </NodeToolbar>
    );
}
