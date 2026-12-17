import type { BudgetSnapshot, TokenSource } from '@prdash/contracts';
import type { Logger } from '@prdash/core';
import { ConnectorFailure, asConnectorFailure, unauthorized, unreachable } from '../../domain/errors.js';

/**
 * The HTTP the Azure DevOps connector speaks: one place that adds the credential and the `api-version`, reads the rate
 * headers, and maps a refusal. A personal access token is sent as HTTP Basic with an empty user name.
 */
export interface AdoClientOptions {
  /** The collection URL: every path goes under it (`https://dev.azure.com/contoso`). */
  root: string;
  /** Where the Graph API is, for requests that ask for it; none for an edition without one. */
  graphRoot?: string;
  apiVersion: string;
  tokens: TokenSource;
  fetch: typeof fetch;
  log: Logger;
  now: () => number;
  /** Abandon a request after this long. Default 30 s. */
  timeoutMs?: number;
}

export interface AdoRequest {
  /** A project name or id: the path then starts at `/{project}/_apis`. */
  project?: string;
  signal?: AbortSignal;
  /** What is being read, for messages: `the projects`. */
  what?: string;
  query?: Readonly<Record<string, string>>;
  /** `stable` (default) sends the edition's version, `preview` adds `-preview`, `none` sends no version. */
  version?: 'stable' | 'preview' | 'none';
  accept?: string;
  /** Send this to the Graph API's host (`graphRoot`) instead of the collection. */
  graph?: boolean;
}

export interface AdoResponse {
  status: number;
  headers: Headers;
  json(): Promise<unknown>;
  bytes(): Promise<Uint8Array>;
}

export interface AdoClient {
  /** One request. A non-2xx answer throws the `ConnectorFailure` it means; so does a network failure or a sign-in page. */
  get(path: string, opts?: AdoRequest): Promise<AdoResponse>;
  /** Every page of a list that pages by `$top` and `$skip`, until a page comes back empty (a server may cap a page below `$top`). */
  skipPages(path: string, opts?: AdoRequest & { top?: number }): AsyncIterable<unknown>;
  /** Every page of a list that pages by the `x-ms-continuationtoken` header. */
  tokenPages(path: string, opts?: AdoRequest & { top?: number }): AsyncIterable<unknown>;
  budget(): BudgetSnapshot;
}

const MAX_PAGES = 500;
const MAX_BYTES = 10 * 1024 * 1024;
/** Azure DevOps throttles by usage in a sliding window; until it says otherwise assume a fresh allowance. */
const WINDOW_MS = 300_000;
const ALLOWANCE = 200;

export function createAdoClient(o: AdoClientOptions): AdoClient {
  const root = new URL(o.root);
  let budget: BudgetSnapshot = { remaining: ALLOWANCE, resetAt: o.now() + WINDOW_MS, limit: ALLOWANCE, used: 0 };

  const readBudget = (h: Headers): void => {
    const num = (k: string): number | undefined => {
      const v = h.get(k);
      const n = v === null ? NaN : Number(v);
      return Number.isFinite(n) ? n : undefined;
    };
    const remaining = num('x-ratelimit-remaining');
    const reset = num('x-ratelimit-reset');
    const after = num('retry-after');
    if (remaining === undefined && after === undefined) return;
    const limit = num('x-ratelimit-limit') ?? budget.limit;
    // A wait in seconds is relative to now, so it holds however far this machine's clock is from the service's.
    const resetAt = after !== undefined ? o.now() + after * 1000 : reset !== undefined ? reset * 1000 : budget.resetAt;
    const left = remaining ?? 0;
    budget = { remaining: left, resetAt, ...(limit === undefined ? {} : { limit, used: Math.max(0, limit - left) }) };
  };

  const graph = o.graphRoot === undefined ? undefined : new URL(o.graphRoot);
  const urlFor = (path: string, r: AdoRequest, extra: Record<string, string> = {}): URL => {
    if (r.graph === true && graph === undefined) throw new ConnectorFailure('unsupported', 'This Azure DevOps edition has no Graph API.');
    const at = r.graph === true && graph !== undefined ? graph : root;
    const u = new URL(`${at.pathname.replace(/\/$/, '')}${r.project === undefined ? '' : `/${encodeURIComponent(r.project)}`}/_apis${path}`, at.origin);
    const v = r.version ?? 'stable';
    const params: [string, string][] = [...Object.entries(r.query ?? {}), ...Object.entries(extra)];
    if (v !== 'none') params.push(['api-version', v === 'preview' ? `${o.apiVersion}-preview` : o.apiVersion]);
    u.search = params.map(([k, val]) => `${k}=${encodeURIComponent(val)}`).join('&');
    return u;
  };

  async function request(url: URL, r: AdoRequest): Promise<AdoResponse> {
    const secret = (await o.tokens.getToken()).reveal();
    const basic = Buffer.from(`:${secret}`).toString('base64');
    const secrets = [secret, basic];
    const started = o.now();
    const timeout = AbortSignal.timeout(o.timeoutMs ?? 30_000);
    const signal = r.signal === undefined ? timeout : AbortSignal.any([r.signal, timeout]);
    let res: Response;
    try {
      res = await o.fetch(url, { method: 'GET', headers: { authorization: `Basic ${basic}`, accept: r.accept ?? 'application/json', 'user-agent': 'prdash' }, signal });
    } catch (e) {
      if (r.signal?.aborted === true) throw r.signal.reason instanceof Error ? r.signal.reason : new Error('aborted');
      throw unreachable({ ...(r.what === undefined ? {} : { what: r.what }), cause: e }, secrets);
    }
    o.log.debug('ado.request', { method: 'GET', path: url.pathname, status: res.status, ms: o.now() - started });
    readBudget(res.headers);
    // The hosted service answers an unauthenticated call with 203 and its sign-in page, never a 401.
    if (res.status === 203 || res.headers.has('x-tfs-fedauthredirect')) {
      await res.body?.cancel().catch(() => undefined);
      throw unauthorized({ ...(r.what === undefined ? {} : { what: r.what }), status: 401 }, secrets);
    }
    if (!res.ok) {
      const headers: Record<string, string> = {};
      res.headers.forEach((v, k) => (headers[k.toLowerCase()] = v));
      if (res.status === 400) {
        const typeKey = await errorKey(res);
        throw new ConnectorFailure(
          'unsupported',
          /Version/.test(typeKey ?? '')
            ? `This Azure DevOps server does not accept the API version this app uses (${o.apiVersion}). It may be an older release than this app supports.`
            : `Azure DevOps refused ${r.what ?? 'the request'} as malformed${typeKey === undefined ? '' : ` (${typeKey})`}.`,
          { status: 400, secrets },
        );
      }
      await res.body?.cancel().catch(() => undefined);
      throw asConnectorFailure({ status: res.status, headers }, { now: o.now(), ...(r.what === undefined ? {} : { what: r.what }), secrets });
    }
    return {
      status: res.status,
      headers: res.headers,
      json: async () => {
        try {
          return (await res.json()) as unknown;
        } catch (e) {
          throw new ConnectorFailure('unsupported', `${r.what ?? 'Azure DevOps'} did not answer with JSON. A proxy or sign-in page may be in the way.`, { cause: e, secrets });
        }
      },
      bytes: async () => {
        const length = Number(res.headers.get('content-length') ?? 0);
        if (length > MAX_BYTES) throw new ConnectorFailure('unsupported', `${r.what ?? 'That file'} is larger than ${MAX_BYTES} bytes.`);
        const buf = new Uint8Array(await res.arrayBuffer());
        if (buf.length > MAX_BYTES) throw new ConnectorFailure('unsupported', `${r.what ?? 'That file'} is larger than ${MAX_BYTES} bytes.`);
        return buf;
      },
    };
  }

  return {
    get: (path, opts = {}) => request(urlFor(path, opts), opts),
    async *skipPages(path, opts = {}) {
      const top = opts.top ?? 100;
      let skip = 0;
      for (let n = 0; n < MAX_PAGES; n++) {
        const body = await (await request(urlFor(path, opts, { $top: String(top), $skip: String(skip) }), opts)).json();
        const items = (body as { value?: unknown } | null)?.value;
        if (!Array.isArray(items)) {
          yield body;
          return;
        }
        if (items.length === 0) return;
        yield body;
        skip += items.length;
      }
    },
    async *tokenPages(path, opts = {}) {
      const top = opts.top ?? 100;
      let token: string | undefined;
      for (let n = 0; n < MAX_PAGES; n++) {
        const res = await request(urlFor(path, opts, { $top: String(top), ...(token === undefined ? {} : { continuationToken: token }) }), opts);
        yield await res.json();
        token = res.headers.get('x-ms-continuationtoken') ?? undefined;
        if (token === undefined || token === '') return;
      }
    },
    budget: () => ({ ...budget }),
  };
}

/** The `typeKey` of an error body, which names the problem without echoing what was sent. */
async function errorKey(res: Response): Promise<string | undefined> {
  try {
    const body = (await res.json()) as { typeKey?: unknown };
    return typeof body.typeKey === 'string' && /^[A-Za-z]+$/.test(body.typeKey) ? body.typeKey : undefined;
  } catch {
    return undefined;
  }
}
