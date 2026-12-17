import type { ReactNode } from 'react';
import { cn } from 'cn';
import { Switch } from '@flux/ui/switch';

/** Un grupo de ajustes, con el título fuera de la tarjeta. `rows`: dentro van filas. */
export function SectionCard({
    title,
    description,
    action,
    rows,
    children,
}: {
    title?: string;
    description?: string;
    action?: ReactNode;
    rows?: boolean;
    children: ReactNode;
}) {
    return (
        <section>
            {(title || description || action) && (
                <header className="mb-1.5 flex items-end justify-between gap-4 px-1">
                    <div>
                        {title && <h2 className="font-medium">{title}</h2>}
                        {description && <p className="max-w-prose text-xs text-muted-foreground">{description}</p>}
                    </div>
                    {action}
                </header>
            )}
            <div className={cn('rounded-lg border bg-card px-3', rows ? 'divide-y' : 'py-3')}>{children}</div>
        </section>
    );
}

export function SettingRow({
    title,
    description,
    children,
}: {
    title: string;
    description?: string;
    children?: ReactNode;
}) {
    return (
        <div className="flex min-h-10 items-center justify-between gap-6 py-1.5">
            <div className="min-w-0">
                <p>{title}</p>
                {description && <p className="text-xs text-muted-foreground">{description}</p>}
            </div>
            <div className="shrink-0">{children}</div>
        </div>
    );
}

export function ToggleRow({
    title,
    description,
    checked,
    onChange,
    disabled,
}: {
    title: string;
    description?: string;
    checked: boolean;
    onChange: (checked: boolean) => void;
    disabled?: boolean;
}) {
    return (
        <SettingRow title={title} description={description}>
            <Switch checked={checked} onCheckedChange={onChange} disabled={disabled} aria-label={title} />
        </SettingRow>
    );
}
