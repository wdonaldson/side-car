import { createFileFactProvider } from '../sections/facts/index.js';
import type { FactProviderRegistration } from './context.js';

export const fileProvider: FactProviderRegistration = (ctx) => createFileFactProvider({ prs: ctx.prs });
