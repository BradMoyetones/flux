export const ACTION_LABELS: Record<string, string> = {
    send_message: 'Enviar texto',
    send_media: 'Enviar archivo',
    check_session: 'Comprobar sesión',
    get_contacts: 'Contactos',
    get_group_info: 'Grupos',
};

/** Las que se pueden elegir en un nodo. Las demás solo aparecen en flujos que ya las usan. */
export const OFFERED_ACTIONS: string[] = ['send_message', 'send_media', 'check_session'];
