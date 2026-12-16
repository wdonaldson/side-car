/**
 * A small typed client for the routes in `api.ts`. Each method sends the body the route's schema allows and returns
 * the response its schema promises, checked at run time; anything else is an `ApiError`. It uses the browser's
 * same-origin cookie, so it holds no token.
 */
import { Value } from '@sinclair/typebox/value';
import { ErrorResponse, routes, type BodyOf, type ResponseOf, type RouteDef } from './api.js';

export class ApiError extends Error {
  constructor(
    readonly status: number,
    /** The server's error code, e.g. `action-id-expired`, or `bad-response` when the reply broke its schema. */
    readonly code: string,
    message: string,
  ) {
    super(message);
    this.name = 'ApiError';
  }
}

export interface ClientOptions {
  /** Defaults to the page's own origin. */
  readonly baseUrl?: string;
  /** Defaults to the global `fetch`; tests pass one that talks to an in-process server. */
  readonly fetch?: typeof fetch;
}

export interface ApiClient {
  version(): Promise<ResponseOf<typeof routes.version>>;
  intent(body: BodyOf<typeof routes.intent>): Promise<ResponseOf<typeof routes.intent>>;
  sampleAction(body: BodyOf<typeof routes.sampleAction>): Promise<ResponseOf<typeof routes.sampleAction>>;
}

export function createApiClient(options: ClientOptions = {}): ApiClient {
  const doFetch = options.fetch ?? globalThis.fetch.bind(globalThis);
  const base = options.baseUrl ?? '';

  async function call<R extends RouteDef>(def: R, body?: BodyOf<R>): Promise<ResponseOf<R>> {
    const init: RequestInit = { method: def.method, credentials: 'same-origin' };
    if (body !== undefined) {
      init.headers = { 'content-type': 'application/json' };
      init.body = JSON.stringify(body);
    }
    const res = await doFetch(`${base}${def.path}`, init);
    const text = await res.text();
    let json: unknown;
    try {
      json = text === '' ? undefined : JSON.parse(text);
    } catch {
      throw new ApiError(res.status, 'bad-response', `${def.method} ${def.path}: the reply is not JSON`);
    }
    if (!res.ok) {
      const err = Value.Check(ErrorResponse, json) ? json : undefined;
      throw new ApiError(res.status, err?.error ?? 'error', err?.detail ?? `${def.method} ${def.path} answered ${res.status}`);
    }
    if (!Value.Check(def.response, json)) {
      throw new ApiError(res.status, 'bad-response', `${def.method} ${def.path}: the reply does not match its schema`);
    }
    return json as ResponseOf<R>;
  }

  return {
    version: () => call(routes.version),
    intent: (body) => call(routes.intent, body),
    sampleAction: (body) => call(routes.sampleAction, body),
  };
}
