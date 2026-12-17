/** @prdash/shared: API schema, typed client and DTOs. No logic. */

/** The loopback address the service binds to. Never 0.0.0.0. */
export const LOOPBACK_HOST = '127.0.0.1';
/** Default port for the local service. */
export const DEFAULT_PORT = 4317;
/** Query parameter and cookie that carry the launch token. */
export const TOKEN_PARAM = 'token';
export const TOKEN_COOKIE = 'prdash_token';

export * from './api.js';
export * from './client.js';
export * from './names.js';
export * from './screens.js';
