import { invoke } from '@tauri-apps/api/core';

/** Un clic en un aviso del sistema, con el `NotificationTarget` que hay que abrir. */
export const NOTIFICATION_OPEN_EVENT = 'notification://open';

export const notifications = {
  testNotification: () => invoke<void>('cmd_test_notification'),
};
