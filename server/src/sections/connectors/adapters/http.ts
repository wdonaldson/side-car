import { readFileSync } from 'node:fs';
import { rootCertificates } from 'node:tls';
import { EnvHttpProxyAgent, fetch as undiciFetch, type Dispatcher } from 'undici';

/**
 * The one HTTP path of every connector behind a company network (F01 T032, #145): an HTTPS proxy, hosts that skip it, and a
 * custom CA bundle for a server whose certificate a private authority signed (GitHub Enterprise Server and Azure DevOps Server
 * often are). The connectors take a `fetch`; this builds it. With nothing configured it is the platform's own `fetch`.
 *
 * `undici` is the HTTP client Node's own `fetch` is built on; its `EnvHttpProxyAgent` is the dispatcher that does proxying,
 * `NO_PROXY` matching and a CA on every route, so this file is a thin, explicit layer over it (MIT, already in the tree).
 * Nothing here reads the process environment: the composition root passes `env` to `networkFromEnv`.
 *
 * A proxy URL can carry credentials (`http://user:pass@proxy:3128`). They go to the proxy and nowhere else: `describeNetwork`
 * is the only thing a log may take from a config, and it drops them.
 */
export interface NetworkConfig {
  /** Where requests to `https://` hosts go. */
  httpsProxy?: string;
  /** Where requests to `http://` hosts go (a local or test server; a token must not cross a network in the clear). */
  httpProxy?: string;
  /** Hosts that go direct: comma-separated names, `.suffix` or `*.suffix`, with an optional `:port`; `*` for all. */
  noProxy?: string;
  /** A PEM file of the authorities to trust, in addition to the usual ones (github.com and the rest keep working). */
  caBundlePath?: string;
}

const PROXY_PROTOCOLS = new Set(['http:', 'https:']);

/** A proxy URL, checked: the shape a dispatcher can use. The message never repeats the value, since it can hold a password. */
function checkProxy(name: string, value: string): string {
  let u: URL;
  try {
    u = new URL(value);
  } catch {
    throw new Error(`${name} is not a URL. Use http://host:port or https://host:port.`);
  }
  if (!PROXY_PROTOCOLS.has(u.protocol)) throw new Error(`${name} must start with http:// or https://.`);
  return value;
}

/** What the environment says: `HTTPS_PROXY`, `HTTP_PROXY`, `NO_PROXY` (either case), and `PRDASH_CA_BUNDLE`, the path of a PEM file. Empty values are unset. */
export function networkFromEnv(env: Readonly<Record<string, string | undefined>>): NetworkConfig {
  const pick = (...names: string[]): string | undefined => {
    for (const n of names) {
      const v = env[n]?.trim();
      if (v !== undefined && v !== '') return v;
    }
    return undefined;
  };
  const httpsProxy = pick('HTTPS_PROXY', 'https_proxy');
  const httpProxy = pick('HTTP_PROXY', 'http_proxy');
  const noProxy = pick('NO_PROXY', 'no_proxy');
  const caBundlePath = pick('PRDASH_CA_BUNDLE');
  return {
    ...(httpsProxy === undefined ? {} : { httpsProxy: checkProxy('HTTPS_PROXY', httpsProxy) }),
    ...(httpProxy === undefined ? {} : { httpProxy: checkProxy('HTTP_PROXY', httpProxy) }),
    ...(noProxy === undefined ? {} : { noProxy }),
    ...(caBundlePath === undefined ? {} : { caBundlePath }),
  };
}

/** True when the config changes nothing: the platform's `fetch` serves. */
export const isDirect = (c: NetworkConfig): boolean => c.httpsProxy === undefined && c.httpProxy === undefined && c.caBundlePath === undefined;

/** What a log or a settings screen may say of a config: the proxy's host and port without credentials, the CA's path, and whether anything is set. */
export function describeNetwork(c: NetworkConfig): { proxy?: string; noProxy?: string; caBundle?: string } {
  const host = (value: string): string => {
    const u = new URL(value);
    return `${u.protocol}//${u.host}`;
  };
  const proxy = c.httpsProxy ?? c.httpProxy;
  return {
    ...(proxy === undefined ? {} : { proxy: host(proxy) }),
    ...(c.noProxy === undefined ? {} : { noProxy: c.noProxy }),
    ...(c.caBundlePath === undefined ? {} : { caBundle: c.caBundlePath }),
  };
}

export interface NetworkFetch {
  fetch: typeof fetch;
  /** Closes the pooled connections. A short-lived process need not call it. */
  close(): Promise<void>;
}

/**
 * The `fetch` for a network config. A CA bundle that cannot be read is an error at once, naming the path, not a failure on
 * the first request. Pass `readFile` in tests.
 */
export function createNetworkFetch(config: NetworkConfig, deps: { readFile?: (path: string) => string; direct?: typeof fetch; defaultRoots?: readonly string[] } = {}): NetworkFetch {
  if (isDirect(config)) return { fetch: deps.direct ?? fetch, close: () => Promise.resolve() };
  let ca: string | undefined;
  if (config.caBundlePath !== undefined) {
    try {
      ca = (deps.readFile ?? ((p) => readFileSync(p, 'utf8')))(config.caBundlePath);
    } catch {
      throw new Error(`The CA bundle ${config.caBundlePath} cannot be read. Check the path and that it is a PEM file.`);
    }
    if (!ca.includes('BEGIN CERTIFICATE')) throw new Error(`The CA bundle ${config.caBundlePath} has no certificate in it. It must be a PEM file.`);
  }
  // Explicit values, empty when unset: the dispatcher must not fall back to the process environment on its own.
  const dispatcher: Dispatcher = new EnvHttpProxyAgent({
    httpProxy: config.httpProxy ?? '',
    httpsProxy: config.httpsProxy ?? '',
    noProxy: config.noProxy ?? '',
    // `ca` replaces Node's authorities, it does not add to them: pass the usual ones and the bundle, so one private CA for an
    // Enterprise Server does not break github.com.
    ...(ca === undefined ? {} : { connect: { ca: [...(deps.defaultRoots ?? rootCertificates), ca] } }),
  });
  return {
    fetch: ((input: Parameters<typeof fetch>[0], init?: Parameters<typeof fetch>[1]) =>
      undiciFetch(input as never, { ...(init as object), dispatcher } as never) as unknown as Promise<Response>) as typeof fetch,
    close: () => dispatcher.close(),
  };
}
