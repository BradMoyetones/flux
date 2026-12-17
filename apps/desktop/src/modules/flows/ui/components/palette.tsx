import { useState } from 'react';
import { Search, X } from 'lucide-react';
import { InputGroup, InputGroupAddon, InputGroupButton, InputGroupInput } from '@flux/ui/input-group';
import { ScrollArea } from '@flux/ui/scroll-area';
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
            <div className="p-2">
                <InputGroup className="bg-background/60">
                    <InputGroupAddon>
                        <Search className="size-3.5" />
                    </InputGroupAddon>
                    <InputGroupInput
                        value={query}
                        onChange={(e) => setQuery(e.target.value)}
                        placeholder="Buscar nodos"
                        aria-label="Buscar nodos"
                    />
                    {query && (
                        <InputGroupAddon align="inline-end">
                            <InputGroupButton size="icon-xs" aria-label="Limpiar" onClick={() => setQuery('')}>
                                <X />
                            </InputGroupButton>
                        </InputGroupAddon>
                    )}
                </InputGroup>
            </div>
            <ScrollArea className="min-h-0 flex-1">
                <div className="px-2 pb-2">
                    {text && !found.length && (
                        <p className="px-2 py-6 text-center text-xs text-muted-foreground">
                            Ningún nodo coincide con «{query}».
                        </p>
                    )}
                    {categories.map((category) => (
                        <section key={category} className="pb-2">
                            <h3 className="px-2 py-1 text-[11px] leading-4 text-muted-foreground">{category}</h3>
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
                                                className="flex h-7 w-full cursor-grab items-center gap-2 rounded-md px-2 text-left outline-none hover:bg-foreground/5 focus-visible:ring-2 focus-visible:ring-ring/50 active:cursor-grabbing"
                                            >
                                                <Icon className="size-4 shrink-0" style={{ color: spec.color }} />
                                                <span className="truncate">{spec.label}</span>
                                            </button>
                                        </Tip>
                                    );
                                })}
                        </section>
                    ))}
                </div>
            </ScrollArea>
        </div>
    );
}
