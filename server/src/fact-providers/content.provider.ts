import { createContentFactProvider } from '../sections/facts/index.js';
import type { FactProviderRegistration } from './context.js';

export const contentProvider: FactProviderRegistration = (ctx) => createContentFactProvider({ prs: ctx.prs, blobs: ctx.blobs });
