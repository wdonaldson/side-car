import { registerSyncSettings } from '../sections/sync/index.js';
import type { Registration } from './context.js';

/** Sync's settings keys. */
export const syncSettings: Registration = (ctx) => {
  registerSyncSettings(ctx.settingKeys);
};
