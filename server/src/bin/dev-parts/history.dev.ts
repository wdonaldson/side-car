import { createDevHistory } from '../../sections/activity/index.js';
import type { DevContribution } from './context.js';

/** Fictional History for development and the e2e run; the real stores come with the SQLite adapters. */
export const historyDev: DevContribution = async () => ({ history: await createDevHistory() });
