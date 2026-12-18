import { loadBuiltinPack, registerCriteriaSettings } from '../sections/criteria/index.js';
import type { Registration } from './context.js';

/** The built-in criteria are the default of the `criteria.items` setting; an invalid built-in pack stops the start, listing why. */
export const criteriaSettings: Registration = (ctx) => {
  registerCriteriaSettings(ctx.settingKeys, loadBuiltinPack());
};
