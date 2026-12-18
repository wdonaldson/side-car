import { registerServiceSettings } from '../sections/service/settings.js';
import type { Registration } from './context.js';

/** The service's settings keys. */
export const serviceSettings: Registration = (ctx) => {
  registerServiceSettings(ctx.settingKeys);
};
