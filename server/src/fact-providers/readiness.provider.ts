import { createReadinessFactProvider } from '../sections/facts/index.js';
import type { FactProviderRegistration } from './context.js';

export const readinessProvider: FactProviderRegistration = (ctx) => createReadinessFactProvider({ prs: ctx.prs });
