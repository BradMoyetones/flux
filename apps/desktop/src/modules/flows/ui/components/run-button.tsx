import { ChevronDown, Play, Square } from 'lucide-react';
import { Button } from '@flux/ui/button';
import { ActionsMenu } from '@/components/actions';
import { Tip } from '@/components/tip';
import { shortcutText } from '@/shared/shortcuts';
import { startOf, triggersOf } from '../../core/triggers';
import { useFlowStore, useNodesContent } from '../../core/use-flow-store';
import { nodeIcon, useNodeSpecs } from '../../plugins/specs';
import { useEditor } from '../use-editor';

/** Ejecutar el flujo o detenerlo. Si puede empezar por varios sitios, deja elegir por cuál. */
export function RunButton() {
    const { execute } = useEditor();
    const specs = useNodeSpecs();
    const nodes = useNodesContent();
    const isExecuting = useFlowStore((s) => s.isExecuting);
    const stopWorkflow = useFlowStore((s) => s.stopWorkflow);

    if (isExecuting) {
        return (
            <Button variant="destructive" size="sm" onClick={stopWorkflow}>
                <Square />
                Detener
            </Button>
        );
    }
    const triggers = triggersOf(nodes, specs);
    const several = triggers.length > 1;
    return (
        <div className="flex">
            <Tip
                text={several ? `Ejecutar desde «${startOf(nodes, specs)?.data.label}»` : 'Ejecutar el flujo'}
                keys={shortcutText('execute')}
            >
                <Button
                    size="sm"
                    disabled={!nodes.length}
                    onClick={() => execute()}
                    className={several ? 'rounded-r-none' : undefined}
                >
                    <Play />
                    Ejecutar
                </Button>
            </Tip>
            {several && (
                <ActionsMenu
                    label="Elegir por dónde empieza"
                    actions={triggers.map(({ id, type, data }) => ({
                        label: `Desde «${data.label}»`,
                        icon: nodeIcon(specs.find((s) => s.type === type)?.icon),
                        // Dos horarios se suelen llamar igual: los distingue cuándo saltan.
                        keys: data.config.expression,
                        run: () => execute(id),
                    }))}
                >
                    <Button
                        size="icon-sm"
                        aria-label="Elegir por dónde empieza"
                        className="w-5 rounded-l-none border-l border-l-primary-foreground/25"
                    >
                        <ChevronDown />
                    </Button>
                </ActionsMenu>
            )}
        </div>
    );
}
