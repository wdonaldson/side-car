import { redactString } from '@prdash/core';
import type { MockClock } from './clock.js';

/** How a request authenticated, by scheme only. The credential itself is never read into the log. */
export type AuthKind = 'none' | 'bearer' | 'token' | 'basic' | 'other';

export function authKindOf(header: string | undefined): AuthKind {
  const scheme = /^(\S+)/.exec(header ?? '')?.[1]?.toLowerCase();
  if (scheme === undefined) return 'none';
  return scheme === 'bearer' || scheme === 'token' || scheme === 'basic' ? scheme : 'other';
}

/** One request a client sent, read or write, and how the mock answered. */
export interface RequestEntry {
  seq: number;
  /** ISO time on the mock's clock. */
  at: string;
  method: string;
  /** The path as sent (percent-encoding kept), without the query string. */
  path: string;
  query?: string;
  status: number;
  /** Real milliseconds the mock took, faults included. */
  latencyMs: number;
  auth: AuthKind;
  /** Who the credentials named; absent when the call was not authenticated. */
  login?: string;
  /** A GraphQL call's query text and variables, so a test can see which repo it asked about. */
  graphql?: { query: string; variables?: unknown };
}

export type RequestInput = Omit<RequestEntry, 'seq' | 'at' | 'path' | 'query'> & { url: string };

export interface RequestFilter {
  method?: string;
  /** Path starts with this, as sent. */
  pathPrefix?: string;
  /** The path, query string or GraphQL query contains this text (for example `contoso/jobs`). */
  mentions?: string;
}

const MAX_QUERY = 4000;

/**
 * Every request a mock receives, reads and writes, answered or refused, except `/__mock/*`. Tests read it to prove
 * that nothing was asked for a repo the user excluded (AC-F01-4.1) and to count requests per poll against a rate
 * budget (SC-F01-2). Nothing token-shaped is stored: only the auth scheme, never its value.
 */
export class RequestLog {
  readonly #entries: RequestEntry[] = [];
  #seq = 0;

  constructor(private readonly clock: MockClock) {}

  record(input: RequestInput): void {
    const { url, graphql, ...rest } = input;
    const [path = '/', ...q] = url.split('?');
    const query = q.join('?');
    this.#entries.push({
      seq: ++this.#seq,
      at: new Date(this.clock.now()).toISOString(),
      method: rest.method,
      path: redactString(path),
      ...(query === '' ? {} : { query: redactString(query) }),
      status: rest.status,
      latencyMs: rest.latencyMs,
      auth: rest.auth,
      ...(rest.login === undefined ? {} : { login: rest.login }),
      ...(graphql === undefined
        ? {}
        : { graphql: { query: redactString(graphql.query.slice(0, MAX_QUERY)), ...(graphql.variables === undefined ? {} : { variables: JSON.parse(redactString(JSON.stringify(graphql.variables))) as unknown }) } }),
    });
  }

  list(): readonly RequestEntry[] {
    return this.#entries.map((e) => structuredClone(e));
  }

  count(filter: RequestFilter = {}): number {
    return this.#entries.filter((e) => matches(e, filter)).length;
  }

  clear(): void {
    this.#entries.length = 0;
    this.#seq = 0;
  }
}

function matches(e: RequestEntry, f: RequestFilter): boolean {
  if (f.method !== undefined && e.method !== f.method) return false;
  if (f.pathPrefix !== undefined && !e.path.startsWith(f.pathPrefix)) return false;
  if (f.mentions !== undefined) {
    const hay = [e.path, e.query ?? '', e.graphql?.query ?? '', JSON.stringify(e.graphql?.variables ?? '')];
    if (!hay.some((h) => h.includes(f.mentions as string))) return false;
  }
  return true;
}

/** The GraphQL part of a request body, when it is one. */
export function graphqlOf(body: unknown): { query: string; variables?: unknown } | undefined {
  if (typeof body !== 'object' || body === null || Array.isArray(body)) return undefined;
  const b = body as Record<string, unknown>;
  if (typeof b['query'] !== 'string') return undefined;
  return { query: b['query'], ...(b['variables'] === undefined ? {} : { variables: b['variables'] }) };
}
