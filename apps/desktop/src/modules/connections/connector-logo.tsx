import { cn } from 'cn';
import type { Connector } from './connector';

// El logo solo identifica el servicio: no sugiere ningún respaldo.
export function ConnectorLogo({ logo: { Icon, color }, large }: { logo: Connector['logo']; large?: boolean }) {
    return (
        <span
            className={cn(
                'grid shrink-0 place-items-center rounded-lg border bg-background',
                large ? 'size-11' : 'size-9'
            )}
            aria-hidden
        >
            <Icon className={large ? 'size-6' : 'size-5'} style={{ color }} />
        </span>
    );
}
