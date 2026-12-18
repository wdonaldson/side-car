import { createLoggerFactory } from '@prdash/core';
import { settingKeys } from '../../registrations.js';
import { sampleDeps } from '../../service-handlers.js';
import type { DevContribution } from './context.js';

/**
 * Sample data (F18 story 8): the real service's composition, over the committed pack, so the e2e run can walk it. It asks the dev
 * sources whether one is connected, exactly as the real service asks the database.
 */
export const sampleDev: DevContribution = (ctx) => {
  const logs = createLoggerFactory({ destination: { write: (line) => void process.stdout.write(line) } });
  return { sample: sampleDeps({ settingKeys, now: Date.now }, { hasSources: async () => (await ctx.sources.service.list()).length > 0, logs }) };
};
