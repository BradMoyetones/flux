import { Component, type ReactNode } from 'react';
import { Button } from '@flux/ui/button';

interface Props {
    children: ReactNode;
}
interface State {
    error: Error | null;
}

/** Si una pantalla falla al dibujarse, muestra cómo recuperarla en vez de una ventana en blanco. */
export class ErrorBoundary extends Component<Props, State> {
    state: State = { error: null };

    static getDerivedStateFromError(error: Error): State {
        return { error };
    }

    componentDidCatch(error: Error) {
        console.error('Flux crashed:', error);
    }

    render() {
        if (!this.state.error) return this.props.children;

        return (
            <div
                role="alert"
                className="flex h-full flex-col items-center justify-center gap-4 bg-background px-8 text-center text-sm"
            >
                <div className="max-w-md">
                    <p className="text-base font-semibold">Algo salió mal</p>
                    <p className="mt-1 text-muted-foreground">
                        Tus flujos siguen en su carpeta y los cambios sin guardar se conservan. Recargar suele
                        solucionarlo.
                    </p>
                    {this.state.error.message && (
                        <p className="mt-3 rounded-md bg-muted px-3 py-2 font-mono text-xs wrap-anywhere select-text">
                            {this.state.error.message}
                        </p>
                    )}
                </div>
                <Button onClick={() => window.location.reload()}>Recargar</Button>
            </div>
        );
    }
}
