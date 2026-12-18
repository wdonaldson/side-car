import { createPrFactProvider } from '../sections/facts/index.js';
import type { FactProviderRegistration } from './context.js';

export const prProvider: FactProviderRegistration = (ctx) => createPrFactProvider({ prs: ctx.prs });
