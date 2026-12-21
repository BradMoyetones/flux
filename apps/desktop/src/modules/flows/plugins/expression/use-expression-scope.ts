import { createContext, useContext, useEffect, useMemo, useState } from 'react';
import { api, type GlobalVariable } from '@flux/api';
import { useFlowStore } from '../../core/use-flow-store';
import { upstreamNodes, type ExpressionScope } from './scope';

/** El nodo que se está configurando: sus campos leen los resultados de los anteriores. */
const EditingNode = createContext<string | null>(null);
export const EditingNodeProvider = EditingNode.Provider;

let variables: GlobalVariable[] = [];
let loading: Promise<GlobalVariable[]> | null = null;

// shortcut: se vuelven a pedir como mucho cada 10 s; si un día se editan variables con el panel abierto y molesta, suscribirse a sus cambios.
function loadVariables() {
    loading ??= api.config
        .listVariables()
        .then((list) => (variables = list))
        .catch((e) => {
            console.error('No se pudieron leer las variables:', e);
            return variables;
        })
        .finally(() => setTimeout(() => (loading = null), 10_000));
    return loading;
}

/** Lo que pueden leer las expresiones del nodo que se está configurando. Se actualiza con cada ejecución. */
export function useExpressionScope(): ExpressionScope {
    const id = useContext(EditingNode);
    const nodes = useFlowStore((s) => s.nodes);
    const edges = useFlowStore((s) => s.edges);
    const [known, setKnown] = useState(variables);
    useEffect(() => {
        let current = true;
        loadVariables().then((list) => current && setKnown(list));
        return () => {
            current = false;
        };
    }, []);
    return useMemo(
        () => ({ nodes: id ? upstreamNodes(nodes, edges, id) : [], variables: known }),
        [id, nodes, edges, known]
    );
}
