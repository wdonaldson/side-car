/** @prdash/shared: API schema, typed client and DTOs. No logic. */

/** The loopback address the service binds to. Never 0.0.0.0. */
export const LOOPBACK_HOST = '127.0.0.1';
/** Default port for the local service. */
export const DEFAULT_PORT = 4317;
/** Query parameter that carries the launch token. */
export const TOKEN_PARAM = 'token';
/**
 * The cookie that keeps the launch token, named for the port the service listens on (AC-F18-8.15). A browser scopes cookies by host and
 * not by port, so one name would let two copies on 127.0.0.1 (a demo and the real one) overwrite each other's session.
 */
export const tokenCookieName = (port: number): string => `prdash_token_${String(port)}`;

export * from './api.js';
export * from './client.js';
export * from './names.js';
export * from './screens.js';
