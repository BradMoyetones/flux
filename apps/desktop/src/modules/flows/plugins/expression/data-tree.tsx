import { useState } from 'react';
import { ChevronRight, Copy } from 'lucide-react';
import { toast } from 'sonner';
import { cn } from 'cn';
import { ActionsContextMenu } from '@/components/actions';
import { childrenOf, describe, GLOBALS, type ExpressionScope, type ScopeNode } from './scope';

/** Arrastrado a cualquier campo, CodeMirror inserta este texto donde se suelte. */
const DRAG_HINT = 'Arrástralo a un campo o haz clic para insertarlo';

/**
 * Los datos que puede leer el nodo: los resultados de los anteriores, los de entrada, las variables y la fecha.
 * Cada fila se inserta con un clic, se arrastra a un campo o se copia con el clic derecho.
 */
export function DataTree({ scope, onPick }: { scope: ExpressionScope; onPick: (expression: string) => void }) {
    return (
        <div className="flex flex-col gap-1 text-xs" role="tree" aria-label="Datos disponibles">
            {scope.nodes.length === 0 && (
                <p className="px-2 py-1 text-muted-foreground">Conecta nodos antes de este para usar sus resultados.</p>
            )}
            {scope.nodes.map((node) => (
                <Branch
                    key={node.name}
                    path={node.name}
                    title={node.label || node.name}
                    detail={node.name}
                    value={node.output}
                    empty={node.output === undefined ? (node.pending ?? 'Pruébalo para ver sus datos') : undefined}
                    fields={node.output === undefined ? node.fields : undefined}
                    onPick={onPick}
                    open={scope.nodes.length <= 3 && node.output !== undefined}
                />
            ))}
            {scope.inputs.length > 0 && (
                <Group title="Datos de entrada">
                    {scope.inputs.map((i) => (
                        <Leaf
                            key={i.key}
                            path={`input.${i.key}`}
                            label={i.key}
                            detail={String(i.default ?? '')}
                            onPick={onPick}
                        />
                    ))}
                </Group>
            )}
            {scope.variables.length > 0 && (
                <Group title="Variables">
                    {scope.variables.map((v) => (
                        <Leaf
                            key={v.key}
                            path={`vars.${v.key}`}
                            label={v.key}
                            detail={v.secret ? 'Secreta' : v.value}
                            onPick={onPick}
                        />
                    ))}
                </Group>
            )}
            <Group title="Fecha y hora">
                {GLOBALS.map((g) => (
                    <Leaf key={g.key} path={`global.${g.key}`} label={g.key} detail={g.label} onPick={onPick} />
                ))}
            </Group>
        </div>
    );
}

function Group({ title, children }: { title: string; children: React.ReactNode }) {
    const [open, setOpen] = useState(false);
    return (
        <div role="treeitem" aria-expanded={open} aria-selected={false}>
            <button type="button" className={ROW} onClick={() => setOpen(!open)}>
                <Chevron open={open} />
                <span className="font-medium">{title}</span>
            </button>
            {open && (
                <div role="group" className="ml-3 border-l pl-1">
                    {children}
                </div>
            )}
        </div>
    );
}

const ROW =
    'flex h-6 w-full min-w-0 items-center gap-1.5 rounded-md px-1.5 text-left hover:bg-muted focus-visible:bg-muted outline-none';

const Chevron = ({ open }: { open: boolean }) => (
    <ChevronRight className={cn('size-3 shrink-0 text-muted-foreground transition-transform', open && 'rotate-90')} />
);

/** Un dato con más datos dentro: se despliega, y también se puede insertar entero. */
function Branch({
    path,
    title,
    detail,
    value,
    empty,
    fields = [],
    open: initial = false,
    onPick,
}: {
    path: string;
    title: string;
    detail: string;
    value: unknown;
    empty?: string;
    /** Los que tendrá, si todavía no se sabe cuánto valen. */
    fields?: ScopeNode['fields'];
    open?: boolean;
    onPick: (expression: string) => void;
}) {
    const [open, setOpen] = useState(initial);
    const children = childrenOf(value);
    if (!children.length && !empty) return <Leaf path={path} label={title} detail={detail} onPick={onPick} />;
    return (
        <div role="treeitem" aria-expanded={open} aria-selected={false}>
            <Draggable path={path} onPick={onPick}>
                <button type="button" aria-label={open ? 'Plegar' : 'Desplegar'} onClick={() => setOpen(!open)}>
                    <Chevron open={open} />
                </button>
                <span className="truncate font-medium">{title}</span>
                <span className="ml-auto shrink-0 truncate font-mono text-[11px] text-muted-foreground">{detail}</span>
            </Draggable>
            {open && (
                <div role="group" className="ml-3 border-l pl-1">
                    {empty && <p className="px-2 py-0.5 text-muted-foreground">{empty}</p>}
                    {fields.map((f) => (
                        <Leaf key={f.key} path={`${path}.${f.key}`} label={f.key} detail={f.label} onPick={onPick} />
                    ))}
                    {children.map((child) => (
                        <Branch
                            key={child.key}
                            path={`${path}.${child.key}`}
                            title={child.key}
                            detail={describe(child.value)}
                            value={child.value}
                            onPick={onPick}
                        />
                    ))}
                </div>
            )}
        </div>
    );
}

function Leaf({
    path,
    label,
    detail,
    onPick,
}: {
    path: string;
    label: string;
    detail: string;
    onPick: (expression: string) => void;
}) {
    return (
        <div role="treeitem" aria-selected={false}>
            <Draggable path={path} onPick={onPick}>
                <span className="w-3 shrink-0" />
                <span className="max-w-2/3 shrink-0 truncate font-mono">{label}</span>
                <span className="ml-auto min-w-0 truncate text-[11px] text-muted-foreground">{detail}</span>
            </Draggable>
        </div>
    );
}

function Draggable({
    path,
    onPick,
    children,
}: {
    path: string;
    onPick: (expression: string) => void;
    children: React.ReactNode;
}) {
    const expression = `{{${path}}}`;
    return (
        <ActionsContextMenu
            actions={[
                {
                    label: 'Copiar expresión',
                    icon: Copy,
                    run: () =>
                        navigator.clipboard
                            .writeText(expression)
                            .then(() => toast.success('Expresión copiada', { description: expression })),
                },
            ]}
        >
            <div
                draggable
                role="button"
                tabIndex={0}
                onKeyDown={(e) => e.key === 'Enter' && e.target === e.currentTarget && onPick(expression)}
                title={`${expression} · ${DRAG_HINT}`}
                onDragStart={(e) => {
                    e.dataTransfer.setData('text/plain', expression);
                    e.dataTransfer.effectAllowed = 'copy';
                }}
                // Un clic en la flecha despliega; en el resto de la fila, inserta.
                onClick={(e) => !(e.target as HTMLElement).closest('button') && onPick(expression)}
                className={cn(ROW, 'cursor-grab active:cursor-grabbing')}
            >
                {children}
            </div>
        </ActionsContextMenu>
    );
}
