import { useEffect, useState } from 'react';
import { ShieldAlert, ShieldCheck } from 'lucide-react';
import { toast } from 'sonner';
import { api, type CodeNodeType } from '@flux/api';
import { Button } from '@flux/ui/button';
import { confirmAction } from '@/components/confirm-dialog';
import type { CustomFieldProps } from './config-form';

/** El permiso para ejecutar ese código. También se da desde el chat, cuando el asistente quiere probarlo. */
export function PermissionField({ nodeType, config }: CustomFieldProps & { nodeType: CodeNodeType }) {
    const [allowed, setAllowed] = useState<boolean | null>(null);
    useEffect(() => {
        let current = true;
        api.scripts
            .allowed(nodeType, config)
            .then((ok) => current && setAllowed(ok))
            .catch(() => current && setAllowed(false));
        return () => {
            current = false;
        };
    }, [nodeType, config]);

    const allow = async () => {
        const ok = await confirmAction({
            title: 'Permitir en este equipo',
            message:
                'Se ejecutará con los mismos permisos que tu usuario: puede leer y cambiar tus archivos y conectarse a internet. ' +
                'Permítelo solo si sabes lo que hace. Si cambia una letra, Flux volverá a preguntar.',
            action: 'Permitir',
        });
        if (!ok) return;
        await api.scripts
            .allow(nodeType, config)
            .then(() => setAllowed(true))
            .catch((e) => toast.error(String(e)));
    };

    if (allowed === null) return null;
    return allowed ? (
        <p className="flex items-center gap-1.5 text-xs text-muted-foreground">
            <ShieldCheck className="size-4 text-emerald-600 dark:text-emerald-400" />
            Permitido en este equipo
        </p>
    ) : (
        <div className="flex flex-col items-start gap-1.5">
            <p className="flex items-center gap-1.5 text-xs text-muted-foreground">
                <ShieldAlert className="size-4 text-amber-600 dark:text-amber-400" />
                No se ejecuta hasta que lo permitas.
            </p>
            <Button variant="outline" size="sm" onClick={allow}>
                Permitir en este equipo
            </Button>
        </div>
    );
}
