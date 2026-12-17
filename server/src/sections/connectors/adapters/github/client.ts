import type { BudgetSnapshot, TokenSource } from '@prdash/contracts';
import type { Logger } from '@prdash/core';
import { ConnectorFailure, asConnectorFailure, unreachable } from '../../domain/errors.js';

/** The HTTP the GitHub connector speaks: one place that adds the credential, reads the rate headers and maps a refusal. */
export interface GithubClientOptions {
  /** REST root: every path is appended to it. */
  rest: string;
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
  budget(): BudgetSnapshot;
}

export function createGithubClient(o: GithubClientOptions): GithubClient {
  const root = new URL(o.rest);
  // Until the first answer says otherwise, assume a fresh standard allowance; real numbers replace it on every response.
  let budget: BudgetSnapshot = { remaining: 5000, resetAt: o.now() + 3_600_000, limit: 5000, used: 0 };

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
    budget = { remaining, resetAt: reset * 1000, ...(limit === undefined ? {} : { limit }), ...(used === undefined ? {} : { used }) };
  };

  async function request(url: URL, opts: { signal?: AbortSignal; accept?: string; what?: string }): Promise<GithubResponse> {
    const secret = (await o.tokens.getToken()).reveal();
    const started = o.now();
    const timeout = AbortSignal.timeout(o.timeoutMs ?? 30_000);
    const signal = opts.signal === undefined ? timeout : AbortSignal.any([opts.signal, timeout]);
    let res: Response;
    try {
      res = await o.fetch(url, {
        method: 'GET',
        headers: { authorization: `Bearer ${secret}`, accept: opts.accept ?? 'application/vnd.github+json', 'x-github-api-version': '2022-11-28', 'user-agent': 'prdash' },
        signal,
      });
    } catch (e) {
      if (opts.signal?.aborted === true) throw opts.signal.reason instanceof Error ? opts.signal.reason : new Error('aborted');
      throw unreachable({ ...(opts.what === undefined ? {} : { what: opts.what }), cause: e }, [secret]);
    }
    o.log.debug('github.request', { method: 'GET', path: url.pathname, status: res.status, ms: o.now() - started });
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
    budget: () => ({ ...budget }),
  };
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
