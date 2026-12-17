import { z } from 'zod';

export const whatsappNodeSchema = z.object({
  /** Cuenta de WhatsApp. */
  sessionId: z.string().optional().default('default'),
  action: z.enum(['send_message', 'send_media', 'check_session', 'get_contacts', 'get_group_info']),

  sendToGroup: z.boolean().optional(),
  phoneNumber: z.string().optional(),
  groupId: z.string().optional(),
  /** Solo para mostrarlo: el envío usa `groupId`. */
  groupName: z.string().optional(),
  message: z.string().optional(),
  mediaPath: z.string().optional(),
  mediaCaption: z.string().optional(),
}).superRefine((data, ctx) => {
  const require = (key: 'phoneNumber' | 'groupId' | 'message' | 'mediaPath', message: string) => {
    if (!data[key]) ctx.addIssue({ code: 'custom', path: [key], message });
  };
  if (data.action === 'send_message' || data.action === 'send_media') {
    if (data.sendToGroup) require('groupId', 'Elige el grupo de destino');
    else require('phoneNumber', 'Falta el número de destino');
  }
  if (data.action === 'send_message') require('message', 'Falta el mensaje');
  if (data.action === 'send_media') require('mediaPath', 'Falta la ruta del archivo');
});

export type WhatsAppNodeConfig = z.infer<typeof whatsappNodeSchema>;

export const whatsappDefaultConfig: WhatsAppNodeConfig = {
  sessionId: 'default',
  action: 'send_message',
  phoneNumber: '',
  message: '',
};
