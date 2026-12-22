import type { AiMode } from '@flux/api';
import type { ApprovalKind } from './tools';

/** Cuánto permiso pide el asistente, del que más al que menos. */
export const MODES: { id: AiMode; label: string; description: string }[] = [
    { id: 'manual', label: 'Manual', description: 'Pide permiso antes de cambiar o ejecutar cualquier cosa.' },
    {
        id: 'edits',
        label: 'Aceptar cambios',
        description: 'Cambia el lienzo sin preguntar. Para ejecutar, guardar o borrar, pide permiso.',
    },
    {
        id: 'auto',
        label: 'Autónomo',
        description:
            'No pide permiso para nada: ejecuta código en este equipo, envía mensajes, guarda, activa y borra flujos.',
    },
];

export const nextMode = (mode: AiMode): AiMode => MODES[(MODES.findIndex((m) => m.id === mode) + 1) % MODES.length].id;

/** ¿Hay que preguntar antes de algo así? Leer nunca lo pide. */
export const asksFor = (mode: AiMode, kind: ApprovalKind) => mode === 'manual' || (mode === 'edits' && kind !== 'edit');
