import { Search } from 'lucide-react';
import { useReactFlow } from '@xyflow/react';
import { Button } from '@flux/ui/button';
import { Command, CommandEmpty, CommandInput, CommandItem, CommandList } from '@flux/ui/command';
import { Popover, PopoverContent, PopoverTrigger } from '@flux/ui/popover';
import { Tip } from '@/components/tip';
import { plain } from '@/shared/utils/plain';
import { shortcutText } from '@/shared/shortcuts';
import { boxOf } from '../../core/connections';
import type { AppNode } from '../../core/flow-document';
import { useFlowStore } from '../../core/use-flow-store';
import { nodeIcon, useNodeSpecs } from '../../plugins/specs';
import { useEditor, useEditorLayout } from '../use-editor';

/** Primero los que se llaman así; después los que lo usan por dentro (una URL, un texto, otro nodo). */
function matches(_: string, search: string, [title, ...inside]: string[] = []) {
    const wanted = plain(search.trim());
    if (plain(title).includes(wanted)) return 1;
    return plain(inside.join(' ')).includes(wanted) ? 0.5 : 0;
}

/** Encontrar un nodo del flujo e ir a él. */
export function NodeSearch() {
    const open = !!useEditorLayout().searching;
    const { arrange } = useEditor();

    return (
        <Popover open={open} onOpenChange={(searching) => arrange({ searching })}>
            <Tip text="Buscar en el flujo" keys={shortcutText('search')} side="top">
                <PopoverTrigger asChild>
                    <Button variant="ghost" size="icon-xs" aria-label="Buscar en el flujo">
                        <Search />
                    </Button>
                </PopoverTrigger>
            </Tip>
            <PopoverContent
                side="top"
                align="start"
                className="w-72 p-1"
                // Pulsarlo otra vez no abre el buscador del navegador.
                onKeyDown={(e) => (e.ctrlKey || e.metaKey) && e.key === 'f' && e.preventDefault()}
            >
                <Results />
            </PopoverContent>
        </Popover>
    );
}

function Results() {
    const nodes = useFlowStore((s) => s.nodes);
    const specs = useNodeSpecs();
    const { arrange, openNode } = useEditor();
    const { getZoom, setCenter } = useReactFlow();

    const goTo = (node: AppNode) => {
        const { x, y, width, height } = boxOf(node);
        // De lejos no se lee: al llegar, se lee. Si el panel que se abre lo tapa, el lienzo lo corre.
        setCenter(x + width / 2, y + height / 2, { zoom: Math.max(getZoom(), 0.8) });
        arrange({ searching: false });
        openNode(node.id);
    };

    return (
        <Command filter={matches} className="bg-transparent p-0">
            <CommandInput placeholder="Nombre, URL, texto…" aria-label="Buscar en el flujo" />
            <CommandList>
                <CommandEmpty className="text-xs text-muted-foreground">Ningún nodo coincide.</CommandEmpty>
                {nodes.map((node) => {
                    const spec = specs.find((s) => s.type === node.type);
                    const Icon = nodeIcon(spec?.icon);
                    const { label, name, config } = node.data;
                    return (
                        <CommandItem
                            key={node.id}
                            value={node.id}
                            keywords={[`${label} ${name}`, spec?.label ?? '', JSON.stringify(config)]}
                            onSelect={() => goTo(node)}
                        >
                            <Icon style={{ color: spec?.color }} />
                            <span className="min-w-0 flex-1 truncate">{label}</span>
                            <span className="max-w-24 truncate text-xs text-muted-foreground">{name}</span>
                        </CommandItem>
                    );
                })}
            </CommandList>
        </Command>
    );
}
