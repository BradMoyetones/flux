import { useState } from 'react';
import { KeyRound } from 'lucide-react';
import { api } from '@flux/api';
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuLabel, DropdownMenuTrigger } from '@flux/ui/dropdown-menu';
import { InputGroup, InputGroupAddon, InputGroupButton, InputGroupInput } from '@flux/ui/input-group';

/** Contraseñas y tokens: se escriben tapados o se toman de una variable secreta. */
export function SecretField({ id, value, placeholder, onChange }: { id: string; value: string; placeholder?: string; onChange: (value: string) => void }) {
    const [names, setNames] = useState<string[]>([]);
    const isVariable = value.includes('{{');

    const load = () => api.config.listVariables()
        .then((variables) => setNames(variables.filter((v) => v.secret).map((v) => v.key)))
        .catch((e) => console.error('No se pudieron leer las variables:', e));

    return (
        <>
            <InputGroup>
                <InputGroupInput
                    id={id}
                    type={isVariable ? 'text' : 'password'}
                    autoComplete="off"
                    value={value}
                    placeholder={placeholder}
                    onChange={(e) => onChange(e.target.value)}
                    className="text-xs"
                />
                <InputGroupAddon align="inline-end">
                    <DropdownMenu onOpenChange={(open) => { if (open) load(); }}>
                        <DropdownMenuTrigger asChild>
                            <InputGroupButton size="icon-xs" aria-label="Usar una variable secreta">
                                <KeyRound />
                            </InputGroupButton>
                        </DropdownMenuTrigger>
                        <DropdownMenuContent align="end">
                            <DropdownMenuLabel>Variables secretas</DropdownMenuLabel>
                            {names.length === 0 && <DropdownMenuItem disabled>Créalas en Ajustes › Variables</DropdownMenuItem>}
                            {names.map((name) => (
                                <DropdownMenuItem key={name} onSelect={() => onChange(`{{vars.${name}}}`)}>{name}</DropdownMenuItem>
                            ))}
                        </DropdownMenuContent>
                    </DropdownMenu>
                </InputGroupAddon>
            </InputGroup>
            {value && !isVariable && (
                <p className="text-[11px] text-muted-foreground">
                    Así queda escrito en el archivo del flujo. Con una variable secreta se guarda en el llavero.
                </p>
            )}
        </>
    );
}
