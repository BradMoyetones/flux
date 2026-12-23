import { createContext, useContext, useEffect, useMemo, useState } from 'react';
import { api, type GlobalVariable } from '@flux/api';
import { isAutomatic } from '../../core/triggers';
import { useFlowStore, useNodesContent } from '../../core/use-flow-store';
import { upstreamNodes, type ExpressionScope } from './scope';

/** El nodo que se está configurando: sus campos leen los resultados de los anteriores. */
const EditingNode = createContext<string | null>(null);
export const EditingNodeProvider = EditingNode.Provider;

let variables: GlobalVariable[] = [];
let loading: Promise<GlobalVariable[]> | null = null;

/** Los campos de un panel aparecen a la vez: comparten la misma lectura. */
function loadVariables() {
    loading ??= api.config
        .listVariables()
        .then((list) => (variables = list))
        .catch((e) => {
            console.error('No se pudieron leer las variables:', e);
            return variables;
        })
        .finally(() => (loading = null));
    return loading;
}

/** Lo que pueden leer las expresiones del nodo que se está configurando. Se actualiza con cada ejecución. */
export function useExpressionScope(): ExpressionScope {
    const id = useContext(EditingNode);
    const nodes = useNodesContent();
    const edges = useFlowStore((s) => s.edges);
    const inputs = useFlowStore((s) => s.inputs);
    const [known, setKnown] = useState(variables);
    useEffect(() => {
        let current = true;
        loadVariables().then((list) => current && setKnown(list));
        return () => {
            current = false;
        };
    }, []);
    return useMemo(
        () => ({
            nodes: id ? upstreamNodes(nodes, edges, id) : [],
            variables: known,
            // Sus propios valores y los de un disparador se resuelven antes de que existan.
            inputs: nodes.some((n) => n.id === id && !isAutomatic(n)) ? inputs : [],
        }),
        [id, nodes, edges, known, inputs]
    );
}
