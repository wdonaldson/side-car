import { detectEnvironment, registerTimeSettings } from '../sections/settings/index.js';
import type { Registration } from './context.js';

/** The core time settings (active hours and the like), given the machine's own environment. */
export const timeSettings: Registration = (ctx) => {
  registerTimeSettings(ctx.settingKeys, detectEnvironment());
};
