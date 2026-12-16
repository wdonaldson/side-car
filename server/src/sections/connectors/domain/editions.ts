/**
 * GitHub editions (plan D9, F01 T008): the layout of the API each host speaks, as data. The mapping code never asks
 * which host it is talking to; it asks the source's edition for its URLs.
 *
 * - `github.com`: web `https://github.com`, API `https://api.github.com`, GraphQL `/graphql` on the API host.
 * - `ghec` (Enterprise Cloud with data residency): web `https://<tenant>.ghe.com`, API `https://api.<tenant>.ghe.com`.
 * - `ghes` (Enterprise Server): the instance is both: REST under `/api/v3`, GraphQL at `/api/graphql`.
 *
 * `baseUrl` on a source is the web URL, normalised by `normaliseGithubUrl`.
 */
export const GITHUB_EDITIONS = ['github.com', 'ghec', 'ghes'] as const;
export type GithubEditionId = (typeof GITHUB_EDITIONS)[number];

export interface GithubEdition {
  id: GithubEditionId;
  /** The root every REST path is appended to. */
  rest(baseUrl: string): string;
  graphql(baseUrl: string): string;
  /** The host that keys this source's scopes: `gh:<host>/<org>/<repo>`. */
  host(baseUrl: string): string;
}

const withApiHost = (baseUrl: string): string => {
  const u = new URL(baseUrl);
  return `${u.protocol}//api.${u.host}`;
};

const PROFILES: Record<GithubEditionId, GithubEdition> = {
  'github.com': { id: 'github.com', rest: withApiHost, graphql: (b) => `${withApiHost(b)}/graphql`, host: (b) => new URL(b).host },
  ghec: { id: 'ghec', rest: withApiHost, graphql: (b) => `${withApiHost(b)}/graphql`, host: (b) => new URL(b).host },
  ghes: { id: 'ghes', rest: (b) => `${new URL(b).origin}/api/v3`, graphql: (b) => `${new URL(b).origin}/api/graphql`, host: (b) => new URL(b).host },
};

/** The profile for an edition id; none means github.com. Throws for an id this connector does not speak. */
export function githubEdition(id: string | undefined): GithubEdition {
  const key = id ?? 'github.com';
  const profile = (PROFILES as Record<string, GithubEdition | undefined>)[key];
  if (profile === undefined) throw new Error(`GitHub connector: unknown edition "${key}" (known: ${GITHUB_EDITIONS.join(', ')})`);
  return profile;
}

const LOOPBACK = new Set(['localhost', '127.0.0.1', '[::1]']);

/**
 * What the user typed for a host, as the source stores it: `https://<host>` with no path, no trailing slash, a typed `api.`
 * host or `/api/v3` removed. Plain http is only for this machine (a token must not cross a network in the clear), a URL
 * with credentials in it is refused (and never echoed), and the host must suit the edition.
 */
export function normaliseGithubUrl(edition: string, typed: string): string {
  const ed = githubEdition(edition);
  const text = typed.trim();
  let u: URL;
  try {
    u = new URL(/^[a-z][a-z0-9+.-]*:\/\//i.test(text) ? text : `https://${text}`);
  } catch {
    throw new Error('That is not a URL. Type the host, for example github.com or ghe.contoso.test.');
  }
  if (u.username !== '' || u.password !== '') throw new Error('A host URL must not contain credentials: give the token separately.');
  if (u.protocol !== 'https:' && !(u.protocol === 'http:' && LOOPBACK.has(u.hostname))) throw new Error('Use an https:// URL: a token must not be sent in the clear (http is allowed only for this machine).');
  let host = u.host.toLowerCase();
  if (ed.id !== 'ghes' && host.startsWith('api.')) host = host.slice('api.'.length);
  if (ed.id === 'github.com' && host !== 'github.com' && !LOOPBACK.has(u.hostname)) throw new Error('The github.com edition is for github.com. For your own server, choose Enterprise Server.');
  if (ed.id === 'ghec' && !host.endsWith('.ghe.com')) throw new Error('Enterprise Cloud hosts end in .ghe.com, for example contoso.ghe.com.');
  return `${u.protocol}//${host}`;
}
