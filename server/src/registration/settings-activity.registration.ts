import { registerActivitySettings, registerHistorySettings } from '../sections/activity/index.js';
import type { Registration } from './context.js';

/** The Activity log's settings keys. */
export const activitySettings: Registration = (ctx) => {
  registerActivitySettings(ctx.settingKeys);
};

/** History's settings keys. */
export const historySettings: Registration = (ctx) => {
  registerHistorySettings(ctx.settingKeys);
};
