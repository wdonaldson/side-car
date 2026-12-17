import type { ChangeSource, InvolvementHit, InvolvementReason, PrKey } from '@prdash/contracts';
import { ConnectorFailure } from '../../domain/errors.js';
import type { GithubClient } from './client.js';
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
const SCOPES_PER_QUERY = 4;
const NAME = /^[A-Za-z0-9._-]+$/;

/** `gh:<host>/<owner>` is `user:<owner>`, `gh:<host>/<owner>/<repo>` is `repo:<owner>/<repo>`; anything else is dropped. */
export function scopeQualifiers(host: string, scopes: readonly string[]): string[] {
  const out: string[] = [];
  const prefix = `gh:${host}/`;
  for (const s of scopes) {
    if (!s.startsWith(prefix)) continue;
    const parts = s.slice(prefix.length).split('/');
    if (!parts.every((p) => NAME.test(p))) continue;
    if (parts.length === 1) out.push(`user:${parts[0] as string}`);
    else if (parts.length === 2) out.push(`repo:${parts[0] as string}/${parts[1] as string}`);
  }
  return out;
}

const chunks = <T>(xs: readonly T[], n: number): T[][] => {
  const out: T[][] = [];
  for (let i = 0; i < xs.length; i += n) out.push(xs.slice(i, i + n));
  return out;
};

interface Found { prKey: PrKey; updatedAt: number }

export interface SearchDeps {
  client: GithubClient;
  host: string;
  log: { info(msg: string, f?: Record<string, unknown>): void; warn(msg: string, f?: Record<string, unknown>): void };
}

/** Every PR one query finds, in the order the search gives (update time, oldest first). */
async function* run(d: SearchDeps, q: string, signal: AbortSignal | undefined, what: string): AsyncGenerator<Found> {
  let seen = 0;
  const path = `/search/issues?q=${encodeURIComponent(q)}&sort=updated&order=asc&per_page=${PER_PAGE}`;
  for await (const page of d.client.pages(path, { what, ...(signal === undefined ? {} : { signal }) })) {
    const r = parseResponse(SearchPage, what, page);
    for (const item of r.items) {
      const m = /\/repos\/([^/]+\/[^/]+)$/.exec(item.repository_url);
      const t = Date.parse(item.updated_at);
      if (m?.[1] === undefined || !Number.isFinite(t)) throw new ConnectorFailure('unsupported', `GitHub answered ${what} in a form this app does not understand.`);
      seen += 1;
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
export async function* involvement(d: SearchDeps, scopes: readonly string[], signal: AbortSignal): AsyncGenerator<InvolvementHit> {
  const qualifiers = scopeQualifiers(d.host, scopes);
  if (qualifiers.length === 0 || signal.aborted) return;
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
    for (const group of chunks(qualifiers, SCOPES_PER_QUERY)) {
      if (signal.aborted) return;
      for await (const f of run(d, `is:pr is:open ${term} ${group.join(' ')}`, signal, `the ${reason} search`)) {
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
export function changeSource(d: SearchDeps, sourceId: string, scopes: readonly string[], since: number | undefined): ChangeSource {
  return {
    sourceId,
    async *poll(signal) {
      const qualifiers = scopeQualifiers(d.host, scopes);
      if (qualifiers.length === 0 || signal.aborted) return;
      // The search takes whole seconds: round down, so a PR updated within the cursor's second is not missed (sync dedupes by key).
      const from = since === undefined ? 'is:open' : `updated:>=${new Date(Math.floor(since / 1000) * 1000).toISOString().replace(/\.\d{3}Z$/, 'Z')}`;
      const emitted = new Set<string>();
      for (const group of chunks(qualifiers, SCOPES_PER_QUERY)) {
        for await (const f of run(d, `is:pr ${from} ${group.join(' ')}`, signal, 'the pull requests that changed')) {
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
