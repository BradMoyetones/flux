import { useEffect, useId, useState } from "react"
import { Pencil, Plus, Trash2 } from "lucide-react"
import { toast } from "sonner"
import { api, type GlobalVariable } from "@flux/api"
import { Badge } from "@flux/ui/badge"
import { Button } from "@flux/ui/button"
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@flux/ui/dialog"
import { Input } from "@flux/ui/input"
import { Label } from "@flux/ui/label"
import { Spinner } from "@flux/ui/spinner"
import { Switch } from "@flux/ui/switch"
import { confirmAction } from "@/components/confirm-dialog"
import { SectionCard } from "@/modules/settings/ui/components/controls"
import { errorMessage } from "@/shared/utils/error-message"

const EMPTY: GlobalVariable = { key: "", value: "", secret: false }

export function VariablesSection() {
    const [variables, setVariables] = useState<GlobalVariable[]>([])
    const [editing, setEditing] = useState<GlobalVariable | null>(null)

    useEffect(() => {
        api.config.listVariables().then(setVariables).catch((e) => toast.error(errorMessage(e)))
    }, [])

    const remove = async (key: string) => {
        const ok = await confirmAction({
            title: `Eliminar «${key}»`,
            message: `Los flujos que usan {{vars.${key}}} dejarán de funcionar.`,
            action: "Eliminar",
        })
        if (!ok) return
        try {
            setVariables(await api.config.deleteVariable(key))
        } catch (e) {
            toast.error(errorMessage(e))
        }
    }

    return (
        <SectionCard
            description="Se usan en cualquier nodo. El valor de las secretas se guarda en el llavero del sistema, nunca en el archivo del flujo."
            action={
                <Button variant="outline" size="sm" onClick={() => setEditing(EMPTY)}>
                    <Plus />
                    Añadir
                </Button>
            }
        >
            {variables.length === 0 && (
                <p className="py-4 text-center text-xs text-muted-foreground">
                    Todavía no hay variables. Añade, por ejemplo, la contraseña de una página para no escribirla en el flujo.
                </p>
            )}
            <ul className="divide-y divide-border">
                {variables.map((variable) => (
                    <li key={variable.key} className="flex items-center gap-3 py-2">
                        <code className="max-w-1/2 truncate text-xs">{`{{vars.${variable.key}}}`}</code>
                        <span className="min-w-0 flex-1 truncate text-xs text-muted-foreground" title={variable.value}>
                            {variable.secret ? <Badge variant="secondary">Secreta</Badge> : variable.value}
                        </span>
                        <Button variant="ghost" size="icon-sm" aria-label={`Editar ${variable.key}`} onClick={() => setEditing(variable)}>
                            <Pencil />
                        </Button>
                        <Button variant="destructive" size="icon-sm" aria-label={`Eliminar ${variable.key}`} onClick={() => remove(variable.key)}>
                            <Trash2 />
                        </Button>
                    </li>
                ))}
            </ul>

            <Dialog open={!!editing} onOpenChange={(open) => !open && setEditing(null)}>
                {editing && (
                    <VariableDialog
                        key={editing.key}
                        initial={editing}
                        onSaved={(list) => {
                            setVariables(list)
                            setEditing(null)
                        }}
                        onCancel={() => setEditing(null)}
                    />
                )}
            </Dialog>
        </SectionCard>
    )
}

function VariableDialog({ initial, onSaved, onCancel }: {
    initial: GlobalVariable
    onSaved: (variables: GlobalVariable[]) => void
    onCancel: () => void
}) {
    const id = useId()
    const [variable, setVariable] = useState(initial)
    const [error, setError] = useState<string | null>(null)
    const [saving, setSaving] = useState(false)
    const isNew = !initial.key

    const save = async () => {
        setSaving(true)
        setError(null)
        try {
            onSaved(await api.config.saveVariable(variable, initial.key || undefined))
        } catch (e) {
            setError(errorMessage(e))
            setSaving(false)
        }
    }

    return (
        <DialogContent>
            <form
                className="contents"
                onSubmit={(e) => {
                    e.preventDefault()
                    save()
                }}
            >
                <DialogHeader>
                    <DialogTitle>{isNew ? "Nueva variable" : `Editar "${initial.key}"`}</DialogTitle>
                    <DialogDescription>
                        {isNew
                            ? `En los nodos se escribe {{vars.${variable.key || "nombre"}}}.`
                            : "Si cambias el nombre, actualiza también los flujos que la usan."}
                    </DialogDescription>
                </DialogHeader>

                <div className="space-y-1.5">
                    <Label htmlFor={`${id}-key`}>Nombre</Label>
                    <Input
                        id={`${id}-key`}
                        className="font-mono"
                        value={variable.key}
                        onChange={(e) => setVariable({ ...variable, key: e.target.value.trim() })}
                        placeholder="clave_portal"
                        autoComplete="off"
                    />
                </div>
                <div className="space-y-1.5">
                    <Label htmlFor={`${id}-value`}>Valor</Label>
                    <Input
                        id={`${id}-value`}
                        type={variable.secret ? "password" : "text"}
                        value={variable.value}
                        onChange={(e) => setVariable({ ...variable, value: e.target.value })}
                        placeholder={initial.secret && variable.secret ? "Sin cambios" : undefined}
                        autoComplete="off"
                    />
                </div>
                <div className="flex items-center justify-between gap-4">
                    <div>
                        <Label htmlFor={`${id}-secret`}>Secreta</Label>
                        <p className="text-xs text-muted-foreground">Después de guardarla no se puede volver a ver.</p>
                    </div>
                    <Switch
                        id={`${id}-secret`}
                        checked={variable.secret}
                        onCheckedChange={(secret) => setVariable({ ...variable, secret })}
                    />
                </div>
                {error && <p role="alert" className="text-xs text-destructive">{error}</p>}

                <DialogFooter>
                    <Button type="button" variant="outline" onClick={onCancel}>Cancelar</Button>
                    <Button type="submit" disabled={!variable.key || saving}>
                        {saving && <Spinner />}
                        Guardar
                    </Button>
                </DialogFooter>
            </form>
        </DialogContent>
    )
}
