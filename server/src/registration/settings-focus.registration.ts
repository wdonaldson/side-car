import { registerFocusSettings } from '../sections/focus/index.js';
import type { Registration } from './context.js';

/** Focus's settings keys. */
export const focusSettings: Registration = (ctx) => {
  registerFocusSettings(ctx.settingKeys);
};
