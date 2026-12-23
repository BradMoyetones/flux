import { workflows } from './modules/workflows';
import { execution } from './modules/execution';
import { nodes } from './modules/nodes';
import { runs } from './modules/runs';
import { whatsapp } from './modules/whatsapp';
import { window, system } from './modules/window';
import { config } from './modules/config';
import { events } from './modules/events';
import { dialog } from './modules/dialog';
import { scheduler } from './modules/scheduler';
import { profile } from './modules/profile';
import { path } from './modules/path';
import { notifications } from './modules/notifications';
import { ai } from './modules/ai';
import { approvals } from './modules/approvals';
import { google } from './modules/google';
import { mcp } from './modules/mcp';
import { oauth } from './modules/oauth';
import { scripts } from './modules/scripts';

export const api = {
  workflows,
  execution,
  nodes,
  runs,
  whatsapp,
  window,
  system,
  config,
  events,
  dialog,
  scheduler,
  profile,
  path,
  notifications,
  ai,
  approvals,
  google,
  mcp,
  oauth,
  scripts,
};

export { APPROVALS_EVENT } from './modules/approvals';
export { CONFIG_CHANGED_EVENT } from './modules/config';
export { LOG_EVENT } from './modules/window';
export { NOTIFICATION_OPEN_EVENT } from './modules/notifications';
export { WHATSAPP_ACCOUNTS_EVENT } from './modules/whatsapp';
export type { ClaudeCodeEvent, ClaudeCodeRun } from './modules/ai';
export type { CodeNodeType } from './modules/scripts';
export * from './types';
