import type { ReactNode } from 'react';
import { ChevronRight, Plus, Settings2 } from 'lucide-react';
import type { Overlap } from '@flux/api';
import { Button } from '@flux/ui/button';
import { Label } from '@flux/ui/label';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@flux/ui/select';
import { Switch } from '@flux/ui/switch';
import { Textarea } from '@flux/ui/textarea';
import { useTabId } from '@/shared/state/tab-context';
import { isAutomatic, runsAlone, triggersOf } from '../../core/triggers';
import { useFlowDirty, useFlowStore, useNodesContent } from '../../core/use-flow-store';
import { activeFields, nodeIcon, useNodeSpecs } from '../../plugins/specs';
import { useEditor } from '../use-editor';
import { FlowInputs } from './flow-inputs';
import { PanelHeader, PanelScroll } from './panel';

/** La descripción del flujo, cuándo se ejecuta y qué datos pide. */
export function FlowPanel() {
    const description = useFlowStore((s) => s.description);
    const setDescription = useFlowStore((s) => s.setDescription);
    const automatic = useFlowStore((s) => runsAlone(s.nodes));

    return (
        <div className="flex h-full flex-col bg-background">
            <PanelHeader>
                <Settings2 className="size-4 text-muted-foreground" />
                <h2 className="flex-1 font-medium">Ajustes del flujo</h2>
            </PanelHeader>
            <PanelScroll>
                <div className="flex flex-col gap-3 p-3">
                    <Field label="Descripción">
                        <Textarea
                            aria-label="Descripción"
                            value={description ?? ''}
                            onChange={(e) => setDescription(e.target.value)}
                            placeholder="Qué hace este flujo"
                            className="min-h-16"
                        />
                    </Field>
                    <Field label="Cuándo se ejecuta">
                        <Triggers />
                    </Field>
                    {automatic && <ActiveRow />}
                    <OverlapRow />
                    <FlowInputs />
                </div>
            </PanelScroll>
        </div>
    );
}

/** Los disparadores del flujo: un clic abre el suyo. */
function Triggers() {
    const specs = useNodeSpecs();
    const nodes = useNodesContent();
    const { add, openNode } = useEditor();
    const triggers = triggersOf(nodes, specs);

    return (
        <div className="flex flex-col items-start gap-1">
            {triggers.map(({ id, type, data }) => {
                const spec = specs.find((s) => s.type === type);
                const Icon = nodeIcon(spec?.icon);
                const shown = activeFields(spec?.fields ?? [], data.config).find(
                    (f) => f.kind !== 'select' && spec!.summary.includes(f.key)
                );
                return (
                    <Button
                        key={id}
                        variant="outline"
                        size="sm"
                        className="w-full justify-start font-normal"
                        onClick={() => openNode(id)}
                    >
                        <Icon style={{ color: spec?.color }} />
                        <span className="flex-1 truncate text-left">{data.label}</span>
                        <span className="max-w-1/2 truncate font-mono text-xs text-muted-foreground">
                            {shown && data.config[shown.key]}
                        </span>
                        <ChevronRight className="text-muted-foreground" />
                    </Button>
                );
            })}
            {!triggers.length && <p>Solo cuando pulsas «Ejecutar».</p>}
            <div className="-ml-2 flex flex-wrap">
                {specs.filter(isAutomatic).map((spec) => (
                    <Button key={spec.type} variant="ghost" size="xs" onClick={() => add(spec)}>
                        <Plus />
                        {spec.label}
                    </Button>
                ))}
            </div>
        </div>
    );
}

const OVERLAPS: Record<Overlap, { label: string; help: string }> = {
    skip: {
        label: 'No ejecutar',
        help: 'La nueva no empieza. Solo un horario se salta: un archivo, un mensaje o un correo esperan.',
    },
    queue: { label: 'Hacer cola', help: 'La nueva empieza cuando acabe la que está en marcha.' },
    parallel: { label: 'A la vez', help: 'La nueva empieza ya. En el lienzo se ve la última.' },
};

/** Qué pasa si un disparador u otro flujo lo lanza antes de que acabe. */
function OverlapRow() {
    const overlap = useFlowStore((s) => s.overlap);
    const setOverlap = useFlowStore((s) => s.setOverlap);
    return (
        <div className="space-y-1">
            <div className="flex min-h-7 items-center justify-between gap-3">
                <Label htmlFor="overlap" className="text-[13px] font-normal text-muted-foreground">
                    Si ya está en marcha
                </Label>
                <Select value={overlap} onValueChange={(value) => setOverlap(value as Overlap)}>
                    <SelectTrigger id="overlap" className="w-36">
                        <SelectValue />
                    </SelectTrigger>
                    <SelectContent>
                        {Object.entries(OVERLAPS).map(([value, { label }]) => (
                            <SelectItem key={value} value={value}>
                                {label}
                            </SelectItem>
                        ))}
                    </SelectContent>
                </Select>
            </div>
            <p className="text-[11px] leading-snug text-muted-foreground">
                Cuando empieza solo o lo lanza otro flujo. {OVERLAPS[overlap].help}
            </p>
        </div>
    );
}

/** Pausar un flujo que empieza solo sin quitarle los disparadores. */
function ActiveRow() {
    const dirty = useFlowDirty(useTabId());
    const saved = useFlowStore((s) => s.savedRunningAlone);
    const active = useFlowStore((s) => s.schedule !== null);
    const setActive = useFlowStore((s) => s.setActive);
    return (
        <div className="flex min-h-7 items-center justify-between gap-2">
            <span className="text-muted-foreground">Activo</span>
            {saved ? (
                <Switch
                    aria-label="Activo"
                    checked={active}
                    disabled={dirty}
                    title={dirty ? 'Guarda los cambios primero' : undefined}
                    onCheckedChange={setActive}
                />
            ) : (
                <span>Se activa al guardar</span>
            )}
        </div>
    );
}

function Field({ label, children }: { label: string; children: ReactNode }) {
    return (
        <div className="space-y-1">
            <Label className="text-[13px] font-normal text-muted-foreground">{label}</Label>
            {children}
        </div>
    );
}
