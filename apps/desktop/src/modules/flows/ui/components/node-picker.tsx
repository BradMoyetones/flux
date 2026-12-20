import { Command, CommandEmpty, CommandGroup, CommandInput, CommandItem, CommandList } from '@flux/ui/command';
import type { NodeSpec } from '@flux/api';
import { plain } from '@/shared/utils/plain';
import { nodeIcon, useNodeSpecs } from '../../plugins/specs';

const matches = (value: string, search: string, keywords?: string[]) =>
    plain([value, ...(keywords ?? [])].join(' ')).includes(plain(search.trim())) ? 1 : 0;

/** Elegir el nodo que sigue a otro sin salir del lienzo: se escribe, se baja con las flechas y Enter. */
export function NodePicker({ onPick }: { onPick: (spec: NodeSpec) => void }) {
    const specs = useNodeSpecs().filter((s) => !s.trigger);
    const categories = [...new Set(specs.map((s) => s.category.label))];

    return (
        <Command filter={matches} className="bg-transparent p-0">
            <CommandInput placeholder="Buscar nodos" aria-label="Buscar nodos" />
            <CommandList>
                <CommandEmpty className="text-xs text-muted-foreground">Ningún nodo coincide.</CommandEmpty>
                {categories.map((category) => (
                    <CommandGroup key={category} heading={category}>
                        {specs
                            .filter((s) => s.category.label === category)
                            .map((spec) => {
                                const Icon = nodeIcon(spec.icon);
                                return (
                                    <CommandItem
                                        key={spec.type}
                                        value={spec.label}
                                        keywords={[spec.description, category]}
                                        onSelect={() => onPick(spec)}
                                    >
                                        <Icon style={{ color: spec.color }} />
                                        {spec.label}
                                    </CommandItem>
                                );
                            })}
                    </CommandGroup>
                ))}
            </CommandList>
        </Command>
    );
}
