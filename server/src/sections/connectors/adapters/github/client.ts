import type { BudgetSnapshot, TokenSource } from '@prdash/contracts';
import type { Logger } from '@prdash/core';
import { ConnectorFailure, asConnectorFailure, noAccess, notFound, rateLimited, ssoRequired, unreachable } from '../../domain/errors.js';

/** The HTTP the GitHub connector speaks: one place that adds the credential, reads the rate headers and maps a refusal. */
export interface GithubClientOptions {
  /** REST root: every path is appended to it. */
  rest: string;
  /** The GraphQL endpoint, for `graphql()`. Without it a GraphQL call is refused. */
  graphql?: string;
  tokens: TokenSource;
  fetch: typeof fetch;
  log: Logger;
  now: () => number;
  /** Abandon a request after this long. Default 30 s. */
  timeoutMs?: number;
}

export interface GithubResponse {
  status: number;
  headers: Headers;
  json(): Promise<unknown>;
  bytes(): Promise<Uint8Array>;
}

const MAX_PAGES = 500;
const MAX_BYTES = 10 * 1024 * 1024;

export interface GithubClient {
  /** One request. A non-2xx answer throws the `ConnectorFailure` it means; so does a network failure. */
  get(path: string, opts?: { signal?: AbortSignal; accept?: string; what?: string }): Promise<GithubResponse>;
  /** Every page of a list endpoint, following `Link: rel="next"` only while it stays on the API host. */
  pages(path: string, opts?: { signal?: AbortSignal; what?: string }): AsyncIterable<unknown>;
  /**
   * One GraphQL query. Returns `data`; a top-level error becomes the `ConnectorFailure` it means (not found, no access, rate
   * limited, SSO), never a message from the platform's own words alone. The query's `rateLimit` field, when asked for,
   * updates the GraphQL budget.
   */
  graphql(query: string, variables: Record<string, unknown>, opts?: { signal?: AbortSignal; what?: string }): Promise<Record<string, unknown>>;
  /** The budget that is closest to running out, of the REST and GraphQL allowances (search has its own, per minute). */
  budget(): BudgetSnapshot;
}

export function createGithubClient(o: GithubClientOptions): GithubClient {
  const root = new URL(o.rest);
  // Until the first answer says otherwise, assume a fresh standard allowance; real numbers replace it on every response.
  const fresh: BudgetSnapshot = { remaining: 5000, resetAt: o.now() + 3_600_000, limit: 5000, used: 0 };
  const budgets = new Map<string, BudgetSnapshot>([['core', fresh]]);

  const readBudget = (h: Headers): void => {
    const num = (k: string): number | undefined => {
      const v = h.get(k);
      const n = v === null ? NaN : Number(v);
      return Number.isFinite(n) ? n : undefined;
    };
    const remaining = num('x-ratelimit-remaining');
    const reset = num('x-ratelimit-reset');
    if (remaining === undefined || reset === undefined) return;
    const limit = num('x-ratelimit-limit');
    const used = num('x-ratelimit-used');
    budgets.set(h.get('x-ratelimit-resource') ?? 'core', { remaining, resetAt: reset * 1000, ...(limit === undefined ? {} : { limit }), ...(used === undefined ? {} : { used }) });
  };

  async function request(url: URL, opts: { signal?: AbortSignal; accept?: string; what?: string; json?: unknown }): Promise<GithubResponse> {
    const secret = (await o.tokens.getToken()).reveal();
    const started = o.now();
    // A GraphQL query is a POST that reads: the only non-GET this client sends.
    const method = opts.json === undefined ? 'GET' : 'POST';
    const timeout = AbortSignal.timeout(o.timeoutMs ?? 30_000);
    const signal = opts.signal === undefined ? timeout : AbortSignal.any([opts.signal, timeout]);
    let res: Response;
    try {
      res = await o.fetch(url, {
        method,
        headers: {
          authorization: `Bearer ${secret}`, accept: opts.accept ?? 'application/vnd.github+json', 'x-github-api-version': '2022-11-28', 'user-agent': 'prdash',
          ...(opts.json === undefined ? {} : { 'content-type': 'application/json' }),
        },
        ...(opts.json === undefined ? {} : { body: JSON.stringify(opts.json) }),
        signal,
      });
    } catch (e) {
      if (opts.signal?.aborted === true) throw opts.signal.reason instanceof Error ? opts.signal.reason : new Error('aborted');
      throw unreachable({ ...(opts.what === undefined ? {} : { what: opts.what }), cause: e }, [secret]);
    }
    o.log.debug('github.request', { method, path: url.pathname, status: res.status, ms: o.now() - started });
    readBudget(res.headers);
    if (!res.ok) {
      const headers: Record<string, string> = {};
      res.headers.forEach((v, k) => (headers[k.toLowerCase()] = v));
      await res.body?.cancel().catch(() => undefined);
      throw asConnectorFailure({ status: res.status, headers }, { now: o.now(), ...(opts.what === undefined ? {} : { what: opts.what }), secrets: [secret] });
    }
    return {
      status: res.status,
      headers: res.headers,
      json: async () => {
        try {
          return (await res.json()) as unknown;
        } catch (e) {
          throw new ConnectorFailure('unsupported', `${opts.what ?? 'GitHub'} did not answer with JSON. A proxy or sign-in page may be in the way.`, { cause: e, secrets: [secret] });
        }
      },
      bytes: async () => {
        const length = Number(res.headers.get('content-length') ?? 0);
        if (length > MAX_BYTES) throw new ConnectorFailure('unsupported', `${opts.what ?? 'That file'} is larger than ${MAX_BYTES} bytes.`);
        const buf = new Uint8Array(await res.arrayBuffer());
        if (buf.length > MAX_BYTES) throw new ConnectorFailure('unsupported', `${opts.what ?? 'That file'} is larger than ${MAX_BYTES} bytes.`);
        return buf;
      },
    };
  }

  const urlFor = (path: string): URL => new URL(`${root.pathname.replace(/\/$/, '')}${path}`, root.origin);

  return {
    get: (path, opts = {}) => request(urlFor(path), opts),
    async *pages(path, opts = {}) {
      let next: URL | undefined = urlFor(path);
      for (let n = 0; next !== undefined && n < MAX_PAGES; n++) {
        const res: GithubResponse = await request(next, opts);
        yield await res.json();
        next = nextLink(res.headers.get('link'), root);
        if (next === undefined && /rel="next"/.test(res.headers.get('link') ?? '')) o.log.warn('github.link.foreign', { path: root.pathname });
      }
    },
    async graphql(query, variables, opts = {}) {
      if (o.graphql === undefined) throw new ConnectorFailure('unsupported', 'This source has no GraphQL endpoint configured.');
      const res = await request(new URL(o.graphql), { ...opts, json: { query, variables } });
      const body = await res.json();
      if (typeof body !== 'object' || body === null) throw new ConnectorFailure('unsupported', `${opts.what ?? 'GitHub'} did not answer GraphQL in a form this app understands.`);
      const { data, errors } = body as { data?: Record<string, unknown> | null; errors?: unknown };
      const rl = (data?.['rateLimit'] ?? null) as { limit?: unknown; remaining?: unknown; resetAt?: unknown } | null;
      if (rl !== null && typeof rl.remaining === 'number' && typeof rl.resetAt === 'string' && Number.isFinite(Date.parse(rl.resetAt))) {
        budgets.set('graphql', { remaining: rl.remaining, resetAt: Date.parse(rl.resetAt), ...(typeof rl.limit === 'number' ? { limit: rl.limit, used: rl.limit - rl.remaining } : {}) });
      }
      if (Array.isArray(errors) && errors.length > 0) throw graphqlFailure(errors, o.now(), opts.what, (await o.tokens.getToken()).reveal(), [...budgets.values()]);
      if (data === undefined || data === null) throw new ConnectorFailure('unsupported', `${opts.what ?? 'GitHub'} answered GraphQL with no data.`);
      return data;
    },
    budget: () => {
      const all = [...budgets.entries()].filter(([k]) => k === 'core' || k === 'graphql').map(([, b]) => b);
      const worst = all.reduce((w, b) => (b.remaining < w.remaining ? b : w), all[0] ?? fresh);
      return { ...worst };
    },
  };
}

const DEFAULT_RETRY_MS = 60_000;

/** The failure a GraphQL `errors` list means. GitHub types them (`NOT_FOUND`, `FORBIDDEN`, `RATE_LIMITED`); only the type and a short message are used. */
function graphqlFailure(errors: readonly unknown[], now: number, what: string | undefined, secret: string, budgets: readonly BudgetSnapshot[]): ConnectorFailure {
  const first = (errors[0] ?? {}) as { type?: unknown; message?: unknown };
  const type = typeof first.type === 'string' ? first.type : '';
  const message = typeof first.message === 'string' ? first.message : '';
  const c = { ...(what === undefined ? {} : { what }) };
  if (type === 'NOT_FOUND') return notFound(c, [secret]);
  if (type === 'RATE_LIMITED') {
    const reset = Math.min(...budgets.map((b) => b.resetAt).filter((t) => t > now), now + DEFAULT_RETRY_MS);
    return rateLimited({ ...c, retryAt: reset }, [secret]);
  }
  if (/SAML|single sign-on|SSO/i.test(message)) return ssoRequired(c, [secret]);
  if (type === 'FORBIDDEN' || type === 'INSUFFICIENT_SCOPES') return noAccess(c, [secret]);
  return new ConnectorFailure('unsupported', `${what ?? 'GitHub'} answered a GraphQL error${type === '' ? '' : ` (${type})`} this app does not understand.`, { secrets: [secret] });
}

/** The `rel="next"` URL of a Link header, only when it is on the API's own origin: a token never follows a link to another host. */
export function nextLink(link: string | null, root: URL): URL | undefined {
  if (link === null) return undefined;
  for (const part of link.split(',')) {
    const m = /<([^>]+)>\s*;\s*rel="next"/.exec(part);
    if (m?.[1] === undefined) continue;
    try {
      const u = new URL(m[1], root);
      return u.origin === root.origin ? u : undefined;
    } catch {
      return undefined;
    }
  }
  return undefined;
}
