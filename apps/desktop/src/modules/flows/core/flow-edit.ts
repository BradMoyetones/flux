import { addEdge } from '@xyflow/react';
import type { Given } from '@flux/api';

import type { AppNode } from './flow-document';
import type { FlowState, GetFlow, SetFlow } from './flow-state';
import { givenBy, keepGiven } from './inputs';
import { groupMover, isNote, newNote, toAppNote, toCanvasNote, type AppNote, type CanvasNode } from './notes';
import { nodeNameError, renameReferences, uniqueNodeName } from './node-names';

/** La misma lista si no cambió nada: quien la usa no se vuelve a dibujar. */
const unlessSame = <T>(before: T[], after: T[]) =>
    before.length === after.length && before.every((item, i) => item === after[i]) ? before : after;

const unselected = <T extends { selected?: boolean }>(item: T): T =>
    item.selected ? { ...item, selected: false } : item;

type EditActions = Pick<
    FlowState,
    | 'setWorkflowName'
    | 'setDescription'
    | 'setOverlap'
    | 'setInputs'
    | 'givenFor'
    | 'onNodesChange'
    | 'onEdgesChange'
    | 'onConnect'
    | 'setNodes'
    | 'setEdges'
    | 'addNode'
    | 'duplicateNode'
    | 'removeNode'
    | 'updateNode'
    | 'renameNode'
    | 'setNotes'
    | 'addNote'
    | 'updateNote'
    | 'removeNote'
>;

/** Lo que cambia el documento: nombre, datos de entrada, nodos, conexiones y notas. */
export function editActions(set: SetFlow, get: GetFlow): EditActions {
    const moveGroups = groupMover();

    return {
        setWorkflowName: (workflowName) => set({ workflowName }),
        setDescription: (description) => set({ description }),
        setOverlap: (overlap) => set({ overlap }),

        setInputs: (inputs, renamed) => {
            const { inputs: before, nodes, answers } = get();
            const keep = (given: Given) => keepGiven(given, before, inputs, renamed);
            set({
                inputs,
                answers: answers && { ...answers, given: keep(answers.given) },
                nodes: nodes.map((n) => {
                    const config = renamed
                        ? renameReferences(n.data.config, `input.${renamed.from}`, `input.${renamed.to}`)
                        : n.data.config;
                    const settings = n.data.settings?.inputs
                        ? { ...n.data.settings, inputs: keep(givenBy(n)) }
                        : n.data.settings;
                    return { ...n, data: { ...n.data, config, settings } };
                }),
            });
        },

        givenFor: (from) => {
            const { nodes, answers } = get();
            return { ...givenBy(nodes.find((n) => n.id === from)), ...(answers?.from === from && answers?.given) };
        },

        onNodesChange: (changes) => {
            const { nodes, notes } = get();
            const before: CanvasNode[] = [...notes, ...nodes];
            const after = moveGroups(before, changes.applyTo(before));
            set({
                notes: unlessSame(notes, after.filter(isNote)),
                nodes: unlessSame(
                    nodes,
                    after.filter((n): n is AppNode => !isNote(n))
                ),
            });
        },

        onEdgesChange: (changes) => set({ edges: changes.applyTo(get().edges) }),

        onConnect: (connection) => set({ edges: addEdge(connection, get().edges) }),

        setNodes: (nodes) => set({ nodes }),

        setEdges: (edges) => set({ edges }),

        addNode: ({ type, position, ...data }) => {
            const { nodes } = get();
            const last = nodes[nodes.length - 1];
            const node: AppNode = {
                id: crypto.randomUUID(),
                type,
                // En píxeles enteros: con decimales el texto del nodo se ve borroso.
                position: position
                    ? { x: Math.round(position.x), y: Math.round(position.y) }
                    : last
                      ? { x: Math.round(last.position.x) + 272, y: Math.round(last.position.y) }
                      : { x: 0, y: 0 },
                selected: true,
                data: { name: uniqueNodeName(type, nodes), ...data },
            };
            set({ nodes: [...nodes.map(unselected), node], notes: get().notes.map(unselected) });
            return node.id;
        },

        setNotes: (notes) => set({ notes }),

        addNote: (kind, box) => {
            const { nodes, edges, notes } = get();
            const note: AppNote = { ...newNote(kind, box), selected: true };
            set({
                nodes: nodes.map(unselected),
                edges: edges.map(unselected),
                notes: [...notes.map(unselected), note],
            });
        },

        updateNote: (id, patch) => {
            set({
                notes: get().notes.map((n) =>
                    n.id === id ? { ...n, ...toAppNote({ ...toCanvasNote(n), ...patch }) } : n
                ),
            });
        },

        removeNote: (id) => set({ notes: get().notes.filter((n) => n.id !== id) }),

        duplicateNode: (nodeId) => {
            const node = get().nodes.find((n) => n.id === nodeId);
            return (
                node &&
                get().addNode({
                    type: node.type ?? 'default',
                    position: { x: node.position.x + 32, y: node.position.y + 120 },
                    label: `${node.data.label} (copia)`,
                    config: structuredClone(node.data.config),
                    settings: structuredClone(node.data.settings),
                    version: node.data.version,
                })
            );
        },

        removeNode: (nodeId) => {
            set({
                nodes: get().nodes.filter((n) => n.id !== nodeId),
                edges: get().edges.filter((e) => e.source !== nodeId && e.target !== nodeId),
            });
        },

        updateNode: (nodeId, data) => {
            set({ nodes: get().nodes.map((n) => (n.id === nodeId ? { ...n, data: { ...n.data, ...data } } : n)) });
        },

        renameNode: (nodeId, name) => {
            const { nodes } = get();
            const previous = nodes.find((n) => n.id === nodeId)?.data.name;
            const error = nodeNameError(name, nodeId, nodes);
            if (error || !previous) return error;
            set({
                nodes: nodes.map((n) => ({
                    ...n,
                    data: {
                        ...n.data,
                        name: n.id === nodeId ? name : n.data.name,
                        config: renameReferences(n.data.config, previous, name),
                    },
                })),
            });
        },
    };
}
