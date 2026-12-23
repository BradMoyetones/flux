import type { ComponentType } from 'react';
import type { NodeField, NodeSpec } from '@flux/api';
import { RequestForm } from './http/request-form';

type Config = Record<string, unknown>;

export interface NodeFormProps {
    spec: NodeSpec;
    config: Config;
    /** Los ajustes comunes a todos los nodos. */
    settings: { fields: NodeField[]; config: Config; onChange: (config: Config) => void };
    /** Lo que devolvió la última vez. */
    output: unknown;
    problems?: Record<string, string>;
    /** La pestaña abierta: la misma en el panel y ampliado. */
    tab: string | undefined;
    onTab: (tab: string) => void;
    onChange: (config: Config) => void;
    /** Si se da, un botón para verlo en grande. */
    onExpand?: () => void;
}

/** Los nodos con un formulario propio, a todo el alto del panel. Los demás se dibujan con su descripción. */
export const NODE_FORMS: Record<string, ComponentType<NodeFormProps>> = {
    http: RequestForm,
};
