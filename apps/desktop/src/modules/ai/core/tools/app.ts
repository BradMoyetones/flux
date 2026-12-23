import { z } from 'zod';
import { api, type ConfigPatch } from '@flux/api';
import { GROUPS, type SectionId } from '@/modules/settings/lib/data';
import { useUserStore } from '@/shared/stores/user-store';
import { COLORS, type ColorTheme } from '@/shared/utils/themes';
import { errorMessage } from '@/shared/utils/error-message';
import { findNode, shown } from './shared';
import { defineTool, ToolError, type FieldDiff, type ToolContext } from './types';

/** Lo de fuera del lienzo: variables, conexiones, ajustes y qué se está viendo. */

const MASK = '••••';

export const setVariable = defineTool({
    name: 'set_variable',
    doing: 'Preparando una variable',
    description:
        'Creates or changes a global variable, used as {{vars.NAME}}. Use it with secret: true for the keys, tokens and passwords the person gives you. If you do not know the value, do not make it up: open Ajustes › Variables with show so that the person writes it.',
    input: z.object({
        name: z.string().trim().min(1),
        value: z.string().optional().describe('Leave it out to keep the one it has'),
        secret: z.boolean().optional().describe('Kept in the keychain of the system and never shown'),
        newName: z
            .string()
            .trim()
            .min(1)
            .optional()
            .describe('To rename it. The nodes that use it have to be changed too'),
    }),
    masked: (input) => (input.value === undefined || input.secret === false ? input : { ...input, value: MASK }),
    approval: async ({ name, value, secret, newName }, ctx) => {
        const old = (await ctx.variables()).find((v) => v.key === name);
        const hidden = secret ?? old?.secret ?? false;
        const diff: FieldDiff[] = [
            ...(newName ? [{ key: 'name', field: 'Nombre', before: name, after: newName }] : []),
            ...(value !== undefined
                ? [
                      {
                          key: 'value',
                          field: 'Valor',
                          before: old?.secret ? MASK : shown(old?.value),
                          after: hidden ? MASK : shown(value),
                      },
                  ]
                : []),
            ...(secret !== undefined && secret !== old?.secret
                ? [
                      {
                          key: 'secret',
                          field: 'Secreta',
                          before: shown(old && (old.secret ? 'Sí' : 'No')),
                          after: secret ? 'Sí' : 'No',
                      },
                  ]
                : []),
        ];
        return {
            kind: 'app',
            diff,
            detail: old ? 'La usan todos los flujos que la nombran.' : 'Podrán usarla todos tus flujos.',
        };
    },
    title: ({ name }) => `Guardar la variable ${name}`,
    run: async ({ name, value, secret, newName }, ctx) => {
        const old = (await ctx.variables()).find((v) => v.key === name);
        if (!old && value === undefined) throw new ToolError(`There is no variable "${name}": give its value`);
        // De una secreta no se conoce el valor: vacío significa «sin cambios», y no se puede destapar.
        if (old?.secret && secret === false && value === undefined)
            throw new ToolError('To stop it being secret, give its value again');
        await api.config
            .saveVariable(
                { key: newName ?? name, value: value ?? old?.value ?? '', secret: secret ?? old?.secret ?? false },
                old && name
            )
            .catch(rethrow);
        return { content: `Saved. Use it as {{vars.${newName ?? name}}}` };
    },
});

export const deleteVariable = defineTool({
    name: 'delete_variable',
    doing: 'Quitando una variable',
    description: 'Deletes a global variable. The flows that use it stop working.',
    input: z.object({ name: z.string() }),
    approval: ({ name }) => ({ kind: 'app', detail: `Los flujos que usan {{vars.${name}}} dejarán de funcionar.` }),
    title: ({ name }) => `Eliminar la variable ${name}`,
    run: async ({ name }, ctx) => {
        if (!(await ctx.variables()).some((v) => v.key === name)) throw new ToolError(`There is no variable "${name}"`);
        await api.config.deleteVariable(name).catch(rethrow);
        return { content: 'Deleted' };
    },
});

export const listConnections = defineTool({
    name: 'list_connections',
    doing: 'Mirando las conexiones',
    description:
        'Returns the accounts the person has connected (WhatsApp, Google), the MCP servers and the OAuth 2.0 accesses, with their state. Use their ids in the account fields of the nodes.',
    input: z.object({}),
    title: () => 'Ver las conexiones',
    run: async () => {
        const [whatsapp, { google, mcp, oauth }] = await Promise.all([
            api.whatsapp.listAccounts(),
            api.config.getConfig(),
        ]);
        return {
            content: {
                whatsapp: whatsapp.map(({ id, state, reason, name, phone }) => ({ id, state, reason, name, phone })),
                google: google.accounts,
                mcp: mcp.map(({ name, access, expired, tools }) => ({ name, access, expired, permissions: tools })),
                oauth: oauth.map(({ name, flow, scope, expired }) => ({ name, flow, scope, expired })),
            },
        };
    },
});

const MAX_CHATS = 30;

export const findChats = defineTool({
    name: 'find_whatsapp_chats',
    doing: 'Buscando en WhatsApp',
    description:
        'Looks for contacts and groups by name in a connected WhatsApp account. Use the phone of a contact, or the jid of a group, in the nodes.',
    input: z.object({
        account: z.string().describe('Its id, from list_connections'),
        search: z.string().trim().min(1).describe('Part of the name or of the phone'),
    }),
    approval: () => ({ kind: 'app', detail: 'Los nombres y teléfonos que coincidan se enviarán al modelo.' }),
    title: ({ search }) => `Buscar «${search}» en los contactos de WhatsApp`,
    run: async ({ account, search }) => {
        const [contacts, groups] = await Promise.all([
            api.whatsapp.contacts(account),
            api.whatsapp.groups(account),
        ]).catch(rethrow);
        const matching = (chats: typeof contacts) =>
            chats
                .filter((c) => `${c.name} ${c.phone ?? ''}`.toLowerCase().includes(search.toLowerCase()))
                .slice(0, MAX_CHATS);
        return { content: { contacts: matching(contacts), groups: matching(groups) } };
    },
});

export const listMcpTools = defineTool({
    name: 'list_mcp_tools',
    doing: 'Mirando un servidor MCP',
    description:
        'Returns the tools of a connected MCP server: name, what they do and whether they can change something.',
    input: z.object({ server: z.string().describe('Its name, from list_connections') }),
    title: ({ server }) => `Ver las herramientas de ${server}`,
    run: async ({ server }) => ({ content: await api.mcp.tools(server).catch(rethrow) }),
});

const settingsInput = z.object({
    userName: z.string().trim().min(1).optional(),
    timezone: z.string().optional().describe('IANA name, like America/Bogota. The schedules without their own use it'),
    runInBackground: z.boolean().optional().describe('Keep running when the window is closed'),
    autostart: z.boolean().optional().describe('Start with the system'),
    notifications: z
        .object({
            desktopEnabled: z.boolean(),
            onFlowSuccess: z.boolean(),
            onFlowError: z.boolean(),
            onSessionDisconnect: z.boolean(),
            sound: z.boolean(),
            quietHours: z.boolean(),
            quietFrom: z.string().regex(/^\d{2}:\d{2}$/),
            quietTo: z.string().regex(/^\d{2}:\d{2}$/),
            onlyWhenUnfocused: z.boolean(),
        })
        .partial()
        .optional(),
    theme: z.enum(['light', 'dark', 'system']).optional(),
    color: z
        .enum(COLORS.map((c) => c.value || 'default') as [string, ...string[]])
        .optional()
        .describe('Accent color'),
});

function settings(ctx: ToolContext) {
    const { userName, timezone, runInBackground, autostart, notifications } = useUserStore.getState();
    const { theme, color } = ctx.appearance.get();
    return { userName, timezone, runInBackground, autostart, notifications, theme, color: color || 'default' };
}

export const getSettings = defineTool({
    name: 'get_settings',
    doing: 'Mirando los ajustes',
    description: 'Returns the settings of Flux you can change with update_settings.',
    input: z.object({}),
    title: () => 'Ver los ajustes de Flux',
    run: (_, ctx) => ({ content: settings(ctx) }),
});

export const updateSettings = defineTool({
    name: 'update_settings',
    doing: 'Cambiando los ajustes',
    description:
        'Changes the settings of Flux. Only what you pass changes. Your own permissions and the model you use are chosen by the person: you cannot change them.',
    input: settingsInput,
    approval: ({ notifications, ...rest }, ctx) => {
        const now = settings(ctx);
        const rows = (before: object, after: object): FieldDiff[] =>
            Object.entries(after).map(([key, value]) => ({
                key,
                field: key,
                before: shown((before as Record<string, unknown>)[key]),
                after: shown(value),
            }));
        return {
            kind: 'app',
            diff: [...rows(now, rest), ...rows(now.notifications, notifications ?? {})],
            detail: 'Cambia los ajustes de Flux, no solo los de este flujo.',
        };
    },
    title: () => 'Cambiar los ajustes de Flux',
    run: async ({ theme, color, notifications, ...rest }, ctx) => {
        if (rest.timezone && !(await api.config.listTimezones()).includes(rest.timezone))
            throw new ToolError(`"${rest.timezone}" is not an IANA time zone`);
        const patch: ConfigPatch = {
            ...rest,
            ...(notifications && { notifications: { ...useUserStore.getState().notifications, ...notifications } }),
        };
        // La interfaz se entera por el aviso de que cambió la configuración.
        if (Object.keys(patch).length) await api.config.patchConfig(patch).catch(rethrow);
        if (theme || color)
            ctx.appearance.set({
                ...(theme && { theme }),
                ...(color && { color: (color === 'default' ? '' : color) as ColorTheme }),
            });
        return { content: 'Done' };
    },
});

const SECTIONS = GROUPS.flatMap((g) => g.sections);

export const show = defineTool({
    name: 'show',
    doing: 'Abriendo un panel',
    description:
        'Opens a part of Flux for the person: a node (its config or its result), the runs and the console, the settings of the flow, or a section of Ajustes. Use it when they have to do something by hand, like linking an account or writing a secret, or when they ask to see something.',
    input: z.object({
        what: z.enum(['node', 'result', 'runs', 'flow_settings', 'settings']),
        node: z.string().optional().describe('For node and result'),
        run: z.string().optional().describe('For runs: the one to show'),
        section: z
            .enum(SECTIONS.map((s) => s.id) as [SectionId, ...SectionId[]])
            .optional()
            .describe('For settings'),
        connector: z
            .string()
            .optional()
            .describe(
                'For the connections section: whatsapp, gmail, google-calendar, google-sheets, google-drive, mcp or oauth2'
            ),
    }),
    title: ({ what, node, section }) =>
        what === 'node' || what === 'result'
            ? `Mostrar ${node ?? 'un nodo'}`
            : what === 'runs'
              ? 'Mostrar las ejecuciones'
              : what === 'flow_settings'
                ? 'Mostrar los ajustes del flujo'
                : `Abrir Ajustes › ${SECTIONS.find((s) => s.id === section)?.label ?? 'Perfil'}`,
    run: ({ what, node, run, section = 'profile', connector }, ctx) => {
        if (what === 'node' || what === 'result') {
            if (!node) throw new ToolError('Say which node');
            ctx.reveal(findNode(ctx, node).id, what === 'node' ? 'config' : 'result');
        } else
            ctx.show(what === 'settings' ? { what, section, connector } : what === 'runs' ? { what, run } : { what });
        return { content: 'Shown' };
    },
});

function rethrow(error: unknown): never {
    throw new ToolError(errorMessage(error));
}
