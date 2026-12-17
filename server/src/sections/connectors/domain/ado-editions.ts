/**
 * Azure DevOps editions (plan D9, F01 T009): what differs between the hosted service and a server a company runs, as data.
 * The mapping code never asks which one it is talking to; it asks the source's edition.
 *
 * - `ado-services`: `https://dev.azure.com/<org>`, REST 7.1.
 * - `ado-server`: `https://<host>/<collection>` (the collection is the path, for example `DefaultCollection`), REST 7.0, which
 *   is what Azure DevOps Server 2022 speaks. A profile in v0.1, offered after it (owner decision).
 *
 * A source's `baseUrl` is that collection URL; every API path goes under it, so the collection prefix is the URL itself and
 * never an `if`.
 */
export const ADO_EDITIONS = ['ado-services', 'ado-server'] as const;
export type AdoEditionId = (typeof ADO_EDITIONS)[number];

export interface AdoEdition {
  id: AdoEditionId;
  /** The `api-version` every request carries (resources still in preview add `-preview` themselves). */
  apiVersion: string;
  /** The root every API path is appended to: the collection URL, no trailing slash. */
  rest(baseUrl: string): string;
  /** What keys this source's scopes: `ado:<host>/<org or collection>`, as `host` plus the path. */
  host(baseUrl: string): string;
  /**
   * Where the Graph API lives (security groups and who is in them), or undefined when the edition has none. The hosted service
   * keeps it on its own host (`vssps.dev.azure.com`); a vanity address or a test double serves it under the collection URL.
   */
  graph(baseUrl: string): string | undefined;
  /** Whether the platform vouches for the sign-in name as an email address (Entra and Microsoft accounts, not a Windows `DOMAIN\user`). */
  vouchesForEmail: boolean;
}

const trimmed = (baseUrl: string): URL => {
  const u = new URL(baseUrl);
  u.search = '';
  u.hash = '';
  u.pathname = u.pathname.replace(/\/+$/, '');
  return u;
};
const root = (baseUrl: string): string => {
  const u = trimmed(baseUrl);
  return `${u.origin}${u.pathname}`;
};
const hostKey = (baseUrl: string): string => {
  const u = trimmed(baseUrl);
  return `${u.host}${u.pathname}`;
};

const graphRoot = (baseUrl: string): string => {
  const u = trimmed(baseUrl);
  return u.host.toLowerCase() === 'dev.azure.com' ? `https://vssps.dev.azure.com${u.pathname}` : `${u.origin}${u.pathname}`;
};

const PROFILES: Record<AdoEditionId, AdoEdition> = {
  'ado-services': { id: 'ado-services', apiVersion: '7.1', rest: root, host: hostKey, graph: graphRoot, vouchesForEmail: true },
  'ado-server': { id: 'ado-server', apiVersion: '7.0', rest: root, host: hostKey, graph: () => undefined, vouchesForEmail: false },
};

/** The profile for an edition id; none means Azure DevOps Services. Throws for an id this connector does not speak. */
export function adoEdition(id: string | undefined): AdoEdition {
  const key = id ?? 'ado-services';
  const profile = (PROFILES as Record<string, AdoEdition | undefined>)[key];
  if (profile === undefined) throw new Error(`Azure DevOps connector: unknown edition "${key}" (known: ${ADO_EDITIONS.join(', ')})`);
  return profile;
}

const LOOPBACK = new Set(['localhost', '127.0.0.1', '[::1]']);

/**
 * What the user typed, as the source stores it: `https://<host>/<org or collection>` with no trailing slash, query, `/_apis`
 * or project. Services accepts `dev.azure.com/contoso` and the older `contoso.visualstudio.com`. Plain http is only for this
 * machine, a URL with credentials is refused (and never echoed), and the host and path must suit the edition.
 */
export function normaliseAdoUrl(edition: string, typed: string): string {
  const ed = adoEdition(edition);
  const text = typed.trim();
  let u: URL;
  try {
    u = new URL(/^[a-z][a-z0-9+.-]*:\/\//i.test(text) ? text : `https://${text}`);
  } catch {
    throw new Error('That is not a URL. Type the address of your organisation, for example dev.azure.com/contoso.');
  }
  if (u.username !== '' || u.password !== '') throw new Error('A host URL must not contain credentials: give the token separately.');
  if (u.protocol !== 'https:' && !(u.protocol === 'http:' && LOOPBACK.has(u.hostname))) throw new Error('Use an https:// URL: a token must not be sent in the clear (http is allowed only for this machine).');
  const host = u.host.toLowerCase();
  const segments = u.pathname.split('/').filter((s) => s !== '');
  const cut = segments.indexOf('_apis');
  const path = (cut === -1 ? segments : segments.slice(0, cut)).map((s) => decodeURIComponent(s));
  if (ed.id === 'ado-services') {
    const legacy = /^([a-z0-9][a-z0-9-]*)\.visualstudio\.com$/.exec(host);
    if (legacy?.[1] !== undefined) return `https://dev.azure.com/${legacy[1]}`;
    if (host !== 'dev.azure.com' && !LOOPBACK.has(u.hostname)) throw new Error('Azure DevOps Services lives at dev.azure.com. For your own server, choose Azure DevOps Server.');
    const org = path[0];
    if (org === undefined) throw new Error('Add your organisation to the address, for example dev.azure.com/contoso.');
    return `${u.protocol}//${host}/${encodeURIComponent(org)}`;
  }
  // Server: the collection is the last part of the root, and a virtual directory (`/tfs`) may come before it.
  if (path.length === 0) throw new Error('Add the collection to the address, for example tfs.contoso.test/DefaultCollection.');
  return `${u.protocol}//${host}/${path.map((s) => encodeURIComponent(s)).join('/')}`;
}
