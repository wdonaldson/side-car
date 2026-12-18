import type { Registration } from './context.js';

/** The mock engine is for development and tests only: it is imported, and registered, only when asked for (`PRDASH_ENGINE=mock`). */
export const mockEngine: Registration = async (ctx) => {
  const choice = ctx.env['PRDASH_ENGINE'];
  if (choice === 'mock') {
    const { createMockEngine } = await import('@prdash/mock-engine');
    ctx.add(ctx.engines, createMockEngine());
  } else if (choice !== undefined && choice !== '') {
    throw new Error(`PRDASH_ENGINE must be "mock" or unset, not "${choice}".`);
  }
};
