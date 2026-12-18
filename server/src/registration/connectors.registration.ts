import { createAdoConnector, createGithubConnector } from '../sections/connectors/index.js';
import { networkFetchOf } from './connectors-network.js';
import type { Registration } from './context.js';

/** The built-in connectors are always registered, GitHub first (the order the sources list shows them in). */
export const githubConnector: Registration = (ctx) => {
  ctx.add(ctx.connectors, createGithubConnector({ ...(ctx.logs === undefined ? {} : { logs: ctx.logs }), fetch: networkFetchOf(ctx) }));
};

export const azureDevOpsConnector: Registration = (ctx) => {
  ctx.add(ctx.connectors, createAdoConnector({ ...(ctx.logs === undefined ? {} : { logs: ctx.logs }), fetch: networkFetchOf(ctx) }));
};
