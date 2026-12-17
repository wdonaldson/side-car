import type { ChangeSource, InvolvementHit, InvolvementReason, PrKey } from '@prdash/contracts';
import { ConnectorFailure } from '../../domain/errors.js';
import type { GithubClient } from './client.js';
import { isName } from './names.js';
import { MyTeamList, SearchPage, parseResponse } from './schema.js';

/**
 * The searches behind two reads (F01 T010): who is involved in which PR (five searches, one per way a person ends up in a
 * PR), and which PRs changed since a time (one search ordered by update time). Both go through `GET /search/issues`, limited
 * to the scopes the caller names; a scope outside this source, or one that is not a plain owner or repo name, is ignored.
 */

const PER_PAGE = 100;
/** GitHub's search answers at most this many results for one query. */
const SEARCH_CEILING = 1000;
/** Qualifiers per query: the search API limits a query's length (256 characters) and its operators. */

/**
 * The qualifiers of one query may take this many characters: GitHub refuses a query over 256, and the search words and the `updated:`
 * qualifier go in front of them.
 */
const QUALIFIER_CHARS = 160;
/** An owner given this many repos is searched whole (`user:owner`), then cut back to those repos: one search where there were many. */
const OWNER_WIDE_FROM = 4;

export interface ScopePlan {
  /** The searches' qualifiers, each list for one query. */
  queries: string[][];
  /** Whether a result in `owner/repo` was asked about: an owner searched whole answers for every repo it has, so the rest is dropped. */
  keep(repo: string): boolean;
}

/**
 * What to search for the scopes a poll is given. `gh:<host>/<owner>` is `user:<owner>`, `gh:<host>/<owner>/<repo>` is
 * `repo:<owner>/<repo>`, anything else is dropped. An owner given whole, or four or more of its repos, is one `user:` qualifier
 * (and only the repos named are kept), so a source of fifty repos is searched in a handful of requests and not in dozens: the search API
 * has an allowance of its own, thirty a minute. Qualifiers are packed into as few queries as the length limit allows.
 *
 * `excluded` holds the scope keys the user left out (`gh:<host>/<owner>/<repo>`, or an owner): an owner with anything excluded
 * under it is never searched whole, because that would ask the platform about the excluded repos (F01 US4: nothing excluded
 * is asked about); its included repos are named one by one instead.
 */
export function planScopes(host: string, scopes: readonly string[], excluded: ReadonlySet<string> = new Set()): ScopePlan {
  const left = [...excluded].map((k) => k.toLowerCase());
  const hasExcluded = (owner: string): boolean => left.some((k) => k === `gh:${host}/${owner}`.toLowerCase() || k.startsWith(`gh:${host}/${owner}/`.toLowerCase()));
  const owners = new Map<string, { whole: boolean; repos: Set<string> }>();
  const prefix = `gh:${host}/`;
  for (const s of scopes) {
    if (!s.startsWith(prefix)) continue;
    const parts = s.slice(prefix.length).split('/');
    if (!parts.every(isName)) continue;
    const owner = (parts[0] as string).toLowerCase();
    const held = owners.get(owner) ?? { whole: false, repos: new Set<string>() };
    if (parts.length === 1) held.whole = true;
    else if (parts.length === 2) held.repos.add((parts[1] as string).toLowerCase());
    else continue;
    owners.set(owner, held);
  }
  const names = new Map<string, string>();
  for (const s of scopes) {
    const parts = s.startsWith(prefix) ? s.slice(prefix.length).split('/') : [];
    if (parts.length >= 1 && parts.length <= 2 && parts.every(isName)) names.set(parts.join('/').toLowerCase(), parts.join('/'));
  }
  const qualifiers: string[] = [];
  for (const [owner, held] of owners) {
    if ((held.whole || held.repos.size >= OWNER_WIDE_FROM) && !hasExcluded(owner)) qualifiers.push(`user:${names.get(owner) ?? owner}`);
    else for (const r of held.repos) qualifiers.push(`repo:${names.get(`${owner}/${r}`) ?? `${owner}/${r}`}`);
  }
  const queries: string[][] = [];
  let current: string[] = [];
  let length = 0;
  for (const q of qualifiers) {
    if (current.length > 0 && length + 1 + q.length > QUALIFIER_CHARS) {
      queries.push(current);
      current = [];
      length = 0;
    }
    current.push(q);
    length += (current.length > 1 ? 1 : 0) + q.length;
  }
  if (current.length > 0) queries.push(current);
  return {
    queries,
    keep(repo) {
      const [owner, name] = repo.toLowerCase().split('/');
      const held = owner === undefined ? undefined : owners.get(owner);
      return held !== undefined && (held.whole || (name !== undefined && held.repos.has(name)));
    },
  };
}

/** The qualifiers alone, in the order they are searched. */
export const scopeQualifiers = (host: string, scopes: readonly string[]): string[] => planScopes(host, scopes).queries.flat();

interface Found { prKey: PrKey; updatedAt: number }

export interface SearchDeps {
  client: GithubClient;
  host: string;
  log: { info(msg: string, f?: Record<string, unknown>): void; warn(msg: string, f?: Record<string, unknown>): void };
}

/** Every PR one query finds, in the order the search gives (update time, oldest first). */
async function* run(d: SearchDeps, q: string, signal: AbortSignal | undefined, what: string, keep: ScopePlan['keep']): AsyncGenerator<Found> {
  let seen = 0;
  const path = `/search/issues?q=${encodeURIComponent(q)}&sort=updated&order=asc&per_page=${PER_PAGE}`;
  for await (const page of d.client.pages(path, { what, ...(signal === undefined ? {} : { signal }) })) {
    const r = parseResponse(SearchPage, what, page);
    for (const item of r.items) {
      const m = /\/repos\/([^/]+\/[^/]+)$/.exec(item.repository_url);
      const t = Date.parse(item.updated_at);
      if (m?.[1] === undefined || !Number.isFinite(t)) throw new ConnectorFailure('unsupported', `GitHub answered ${what} in a form this app does not understand.`);
      seen += 1;
      if (!keep(m[1])) continue;
      yield { prKey: `gh:${d.host}/${m[1]}#${item.number}` as PrKey, updatedAt: t };
    }
    if (r.incomplete_results === true || (seen >= SEARCH_CEILING && r.total_count > SEARCH_CEILING)) {
      d.log.warn('github.search.truncated', { total: r.total_count, seen });
      return;
    }
    if (signal?.aborted === true) return;
  }
}

/** The teams the credential is in, as `org/slug`; none when it cannot read them (no `read:org`). */
async function myTeams(d: SearchDeps, signal: AbortSignal | undefined): Promise<string[]> {
  const out: string[] = [];
  try {
    for await (const page of d.client.pages(`/user/teams?per_page=${PER_PAGE}`, { what: 'your teams', ...(signal === undefined ? {} : { signal }) })) {
      for (const t of parseResponse(MyTeamList, 'your teams', page)) out.push(`${t.organization.login}/${t.slug}`);
    }
  } catch (e) {
    if (e instanceof ConnectorFailure && (e.code === 'no-access' || e.code === 'not-found' || e.code === 'sso-required')) {
      d.log.info('github.involvement.teams-unreadable', { code: e.code });
      return [];
    }
    throw e;
  }
  return out;
}

/**
 * The PRs the viewer is involved in, each with every reason found: review requested of them, of a team they are in, authored
 * by them, mentioning them, or involving them in any way (`involves:` also covers comments and assignments). Open PRs only.
 * The hits are merged across the searches, so they arrive when the last search has finished.
 */
export async function* involvement(d: SearchDeps, scopes: readonly string[], signal: AbortSignal, excluded: readonly string[] = []): AsyncGenerator<InvolvementHit> {
  const plan = planScopes(d.host, scopes, new Set(excluded));
  if (plan.queries.length === 0 || signal.aborted) return;
  const hits = new Map<PrKey, { reasons: Set<InvolvementReason>; updatedAt: number }>();

  const searches: { reason: InvolvementReason; term: string }[] = [
    { reason: 'review-requested', term: 'review-requested:@me' },
    { reason: 'author', term: 'author:@me' },
    { reason: 'mentioned', term: 'mentions:@me' },
    { reason: 'involved', term: 'involves:@me' },
  ];
  const teams = await myTeams(d, signal);
  for (const team of teams) searches.push({ reason: 'team-review-requested', term: `team-review-requested:${team}` });

  for (const { reason, term } of searches) {
    for (const group of plan.queries) {
      if (signal.aborted) return;
      for await (const f of run(d, `is:pr is:open ${term} ${group.join(' ')}`, signal, `the ${reason} search`, plan.keep)) {
        const held = hits.get(f.prKey);
        if (held === undefined) hits.set(f.prKey, { reasons: new Set([reason]), updatedAt: f.updatedAt });
        else {
          held.reasons.add(reason);
          held.updatedAt = Math.max(held.updatedAt, f.updatedAt);
        }
      }
    }
  }
  if (signal.aborted) return;
  for (const [prKey, h] of hits) yield { prKey, reasons: [...h.reasons], updatedAt: h.updatedAt };
}

/**
 * One `pr.updated` hint per PR changed since `since` (any state), or per open PR when there is no cursor. Oldest first, so a
 * read stopped by a limit resumes from the last update it reached. The event key carries the platform's own update time.
 */
export function changeSource(d: SearchDeps, sourceId: string, scopes: readonly string[], since: number | undefined, excluded: readonly string[] = []): ChangeSource {
  return {
    sourceId,
    async *poll(signal) {
      const plan = planScopes(d.host, scopes, new Set(excluded));
      if (plan.queries.length === 0 || signal.aborted) return;
      // The search takes whole seconds: round down, so a PR updated within the cursor's second is not missed (sync dedupes by key).
      const from = since === undefined ? 'is:open' : `updated:>=${new Date(Math.floor(since / 1000) * 1000).toISOString().replace(/\.\d{3}Z$/, 'Z')}`;
      const emitted = new Set<string>();
      for (const group of plan.queries) {
        for await (const f of run(d, `is:pr ${from} ${group.join(' ')}`, signal, 'the pull requests that changed', plan.keep)) {
          if (signal.aborted) return;
          const eventKey = `upd:${f.prKey}:${f.updatedAt}`;
          if (emitted.has(eventKey)) continue;
          emitted.add(eventKey);
          yield { sourceId, eventKey, kind: 'pr.updated', prKey: f.prKey, platformAt: f.updatedAt, backfill: since === undefined, payload: {} };
        }
      }
    },
  };
}
