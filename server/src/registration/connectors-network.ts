import { createNetworkFetch, networkFromEnv } from '../sections/connectors/index.js';
import type { RegistrationContext } from './context.js';

/**
 * Behind a company network: an HTTPS proxy and a custom CA bundle from the environment, one dispatcher for every connector. A proxy
 * that is not a URL, or a CA bundle that cannot be read, stops the start with a message that names it.
 */
export const networkFetchOf = (ctx: RegistrationContext) => ctx.once('network-fetch', () => createNetworkFetch(networkFromEnv(ctx.env)).fetch);
