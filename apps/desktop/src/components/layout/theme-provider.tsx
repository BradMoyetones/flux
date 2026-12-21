'use client';

import * as React from 'react';
import { ThemeProvider as NextThemesProvider } from 'next-themes';

// En una app sin servidor el script de next-themes nunca se ejecuta (lo hace index.html): como bloque de datos, React no avisa.
const SCRIPT = { type: 'application/json' };

export function ThemeProvider({ children, ...props }: React.ComponentProps<typeof NextThemesProvider>) {
    return (
        <NextThemesProvider scriptProps={SCRIPT} {...props}>
            {children}
        </NextThemesProvider>
    );
}
