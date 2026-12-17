/** Minúsculas y sin acentos, para buscar y para hacer identificadores. */
export const plain = (text: string) =>
    text
        .toLowerCase()
        .normalize('NFD')
        .replace(/[\u0300-\u036f]/g, '');
