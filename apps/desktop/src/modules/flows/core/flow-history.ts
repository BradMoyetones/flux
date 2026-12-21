import { docToState, snapshotOf, type AppNode, type FlowDoc } from './flow-document';
import type { FlowState, FlowStoreApi } from './flow-state';

// Deshacer: cada ráfaga de cambios del documento (arrastrar un nodo, escribir en un campo) es un paso.
// Lo que no va al archivo (resultados, selección, tamaños) no cuenta, así que ejecutar no llena el historial.
const HISTORY_PAUSE_MS = 500;
const HISTORY_LIMIT = 100;

/** Deshacer y rehacer del flujo de un tab. Se engancha al store que recibe. */
export function flowHistory(store: FlowStoreApi) {
    // La huella del último paso; durante una ráfaga, la de antes de empezarla.
    let recorded = '';
    let inBurst = false;
    let pause: ReturnType<typeof setTimeout> | undefined;
    // Pasos abiertos con `beginStep`: mientras haya alguno, la ráfaga no se cierra por pausa.
    let held = 0;
    // Cada nodo tal como se vio por última vez: un nodo borrado vuelve con su último resultado.
    const seen = new Map<string, AppNode>();

    const closeBurst = () => {
        clearTimeout(pause);
        if (!inBurst) return;
        inBurst = false;
        recorded = snapshotOf(store.getState());
    };

    /** Empieza de cero desde esa huella: lo que se abre del disco no se puede deshacer. */
    const reset = (snapshot: string) => {
        clearTimeout(pause);
        inBurst = false;
        recorded = snapshot;
        store.setState({ past: [], future: [] });
    };

    /** Pone el documento de esa huella, sin perder los resultados ni la selección de los nodos que siguen. */
    const restore = (snapshot: string) => {
        recorded = snapshot;
        const doc = docToState(JSON.parse(snapshot) as FlowDoc);
        const edgeById = new Map(store.getState().edges.map((e) => [e.id, e]));
        const noteById = new Map(store.getState().notes.map((n) => [n.id, n]));
        store.setState({
            ...doc,
            nodes: doc.nodes.map((n) => {
                const before = seen.get(n.id);
                return { ...before, ...n, data: { ...before?.data, ...n.data } };
            }),
            edges: doc.edges.map((e) => ({ ...edgeById.get(e.id), ...e })),
            notes: doc.notes?.map((n) => ({ ...n, selected: noteById.get(n.id)?.selected })),
        });
    };

    const actions: Pick<FlowState, 'undo' | 'redo' | 'beginStep' | 'revert'> = {
        undo: () => {
            closeBurst();
            const { past, future } = store.getState();
            if (!past.length) return;
            store.setState({ past: past.slice(0, -1), future: [...future, recorded] });
            restore(past[past.length - 1]);
        },

        redo: () => {
            closeBurst();
            const { past, future } = store.getState();
            if (!future.length) return;
            store.setState({ past: [...past, recorded], future: future.slice(0, -1) });
            restore(future[future.length - 1]);
        },

        beginStep: () => {
            closeBurst();
            held++;
            let open = true;
            return () => {
                if (!open) return;
                open = false;
                held--;
                if (!held) closeBurst();
            };
        },

        revert: () => {
            closeBurst();
            const { savedSnapshot, past } = store.getState();
            if (recorded === savedSnapshot) return;
            store.setState({ past: [...past, recorded].slice(-HISTORY_LIMIT), future: [] });
            restore(savedSnapshot);
        },
    };

    const unsubscribe = store.subscribe((state) => {
        for (const node of state.nodes) seen.set(node.id, node);
        if (!state.loaded || snapshotOf(state) === recorded) return;
        const starting = !inBurst;
        // Antes del setState, que vuelve a llamar a este listener: así ya ve la ráfaga abierta.
        inBurst = true;
        clearTimeout(pause);
        if (!held) pause = setTimeout(closeBurst, HISTORY_PAUSE_MS);
        // Al empezar la ráfaga, lo de antes pasa a ser un paso; lo que se había deshecho ya no se puede rehacer.
        if (starting) store.setState({ past: [...state.past, recorded].slice(-HISTORY_LIMIT), future: [] });
    });

    return {
        actions,
        reset,
        dispose: () => {
            clearTimeout(pause);
            unsubscribe();
        },
    };
}
