import { useInterval } from '@mantine/hooks';
import { useState } from 'react';

/** Vuelve a dibujar cada medio minuto, para que «hace 8 min» no se quede viejo. */
export function useMinute() {
    const [, setTick] = useState(0);
    useInterval(() => setTick((tick) => tick + 1), 30_000, { autoInvoke: true });
}
