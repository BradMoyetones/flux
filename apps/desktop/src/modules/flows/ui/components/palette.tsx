import { useState } from 'react';
import { cn } from 'cn';
import type { NodeSpec } from '@flux/api';
import { ScrollArea } from '@flux/ui/scroll-area';
import { SidebarGroup, sidebarRow, SidebarSearch } from '@/components/layout/sidebar';
import { Tip } from '@/components/tip';
import { plain } from '@/shared/utils/plain';
import { nodeIcon, useNodeSpecs } from '../../plugins/specs';
import { useEditor } from '../use-editor';

/** Con qué nombre viaja el tipo de nodo al arrastrarlo. */
export const NODE_DRAG = 'application/flux-node-type';

/** Los nodos que se pueden añadir: arrastrándolos o con un clic. */
export function Palette() {
    const specs = useNodeSpecs();
    const [query, setQuery] = useState('');
    const text = plain(query.trim());
    const found = specs.filter((s) => plain(`${s.label} ${s.description} ${s.category.label}`).includes(text));
    const categories = [...new Set(found.map((s) => s.category.label))];

    return (
        <div className="flex h-full flex-col">
            <SidebarSearch value={query} placeholder="Buscar nodos" onChange={setQuery} />
            <ScrollArea className="min-h-0 flex-1">
                <div className="px-2 pb-2">
                    {text && !found.length && (
                        <p className="px-2 py-6 text-center text-xs text-muted-foreground">
                            Ningún nodo coincide con «{query}».
                        </p>
                    )}
                    {categories.map((category) => (
                        <SidebarGroup key={category} title={category}>
                            {found
                                .filter((s) => s.category.label === category)
                                .map((spec) => (
                                    <NodeButton key={spec.type} spec={spec} />
                                ))}
                        </SidebarGroup>
                    ))}
                </div>
            </ScrollArea>
        </div>
    );
}

/** Los mismos nodos en una tira de iconos, para cuando la ventana es estrecha. */
export function PaletteRail() {
    const specs = useNodeSpecs();
    const categories = [...new Set(specs.map((s) => s.category.label))];

    return (
        <ScrollArea className="w-11 shrink-0 border-r">
            <div className="flex flex-col divide-y">
                {categories.map((category) => (
                    <div key={category} role="group" aria-label={category} className="flex flex-col items-center py-1">
                        {specs
                            .filter((s) => s.category.label === category)
                            .map((spec) => (
                                <NodeButton key={spec.type} spec={spec} compact />
                            ))}
                    </div>
                ))}
            </div>
        </ScrollArea>
    );
}

function NodeButton({ spec, compact = false }: { spec: NodeSpec; compact?: boolean }) {
    const { add } = useEditor();
    const Icon = nodeIcon(spec.icon);
    return (
        <Tip text={compact ? `${spec.label}: ${spec.description}` : spec.description} side="right">
            <button
                type="button"
                draggable
                aria-label={compact ? spec.label : undefined}
                onDragStart={(e) => {
                    e.dataTransfer.setData(NODE_DRAG, spec.type);
                    e.dataTransfer.effectAllowed = 'move';
                }}
                onClick={() => add(spec)}
                className={cn(
                    sidebarRow(),
                    'cursor-grab active:cursor-grabbing',
                    compact && 'size-8 justify-center px-0'
                )}
            >
                <Icon className="size-4 shrink-0" style={{ color: spec.color }} />
                {!compact && <span className="truncate">{spec.label}</span>}
            </button>
        </Tip>
    );
}
