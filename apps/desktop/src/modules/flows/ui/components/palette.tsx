import { useState } from 'react';
import { cn } from 'cn';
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
    const { add } = useEditor();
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
                                .map((spec) => {
                                    const Icon = nodeIcon(spec.icon);
                                    return (
                                        <Tip key={spec.type} text={spec.description} side="right">
                                            <button
                                                type="button"
                                                draggable
                                                onDragStart={(e) => {
                                                    e.dataTransfer.setData(NODE_DRAG, spec.type);
                                                    e.dataTransfer.effectAllowed = 'move';
                                                }}
                                                onClick={() => add(spec)}
                                                className={cn(sidebarRow(), 'cursor-grab active:cursor-grabbing')}
                                            >
                                                <Icon className="size-4 shrink-0" style={{ color: spec.color }} />
                                                <span className="truncate">{spec.label}</span>
                                            </button>
                                        </Tip>
                                    );
                                })}
                        </SidebarGroup>
                    ))}
                </div>
            </ScrollArea>
        </div>
    );
}
