import { registerRankingSettings } from '../sections/ranking/index.js';
import type { Registration } from './context.js';

/** Ranking's settings keys. */
export const rankingSettings: Registration = (ctx) => {
  registerRankingSettings(ctx.settingKeys);
};
