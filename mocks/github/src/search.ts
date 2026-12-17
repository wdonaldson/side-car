import type { World, WorldPr, WorldRepo } from './world.js';

/**
 * `GET /search/issues` for pull requests: the qualifiers the connector uses (`is:pr`, `is:open|closed|merged`, `author:`,
 * `mentions:`, `involves:`, `review-requested:`, `team-review-requested:`, `repo:`, `org:`/`user:`, `updated:>=`, `archived:`),
 * with `@me` for the token's user. Any other qualifier is a 422, as on GitHub, so a connector that invents one fails a test.
 */

export interface SearchHit { repo: WorldRepo; pr: WorldPr }
export type SearchOutcome = { hits: SearchHit[] } | { error: string };

const IGNORED = new Set(['archived', 'draft', 'in', 'sort']);

const mentions = (text: string | null, login: string): boolean => text !== null && new RegExp(`(^|[^A-Za-z0-9-])@${login.replace(/[[\]]/g, '\\$&')}(?![A-Za-z0-9-])`).test(text);

const mentioned = (pr: WorldPr, login: string): boolean =>
  mentions(pr.body, login) || pr.issueComments.some((c) => mentions(c.body, login)) || pr.reviewComments.some((c) => mentions(c.body, login)) || pr.reviews.some((r) => mentions(r.body, login));

const commented = (pr: WorldPr, login: string): boolean =>
  pr.issueComments.some((c) => c.user === login) || pr.reviewComments.some((c) => c.user === login) || pr.reviews.some((r) => r.user === login);

export function searchPullRequests(world: World, query: string, me: string): SearchOutcome {
  const terms = query.split(/\s+/).filter((t) => t !== '');
  const scopes: { kind: 'repo' | 'owner'; value: string }[] = [];
  const tests: ((h: SearchHit) => boolean)[] = [];
  let isPr = false;
  const user = (v: string): string => (v === '@me' ? me : v);

  for (const term of terms) {
    const negate = term.startsWith('-');
    const m = /^-?([a-z-]+):(.*)$/.exec(term);
    if (m?.[1] === undefined || m[2] === undefined) continue; // free text: the mock matches everything
    const [, key, value] = m as unknown as [string, string, string];
    if (IGNORED.has(key)) continue;
    const add = (fn: (h: SearchHit) => boolean): void => void tests.push(negate ? (h) => !fn(h) : fn);
    switch (key) {
      case 'is':
        if (value === 'pr') isPr = true;
        else if (value === 'open' || value === 'closed') add((h) => h.pr.state === value);
        else if (value === 'merged') add((h) => h.pr.merged);
        else if (value === 'issue') isPr = false;
        else return { error: `The search contains an unknown "is:" value "${value}".` };
        break;
      case 'type':
        if (value === 'pr') isPr = true;
        break;
      case 'state':
        add((h) => h.pr.state === value);
        break;
      case 'author':
        add((h) => h.pr.author === user(value));
        break;
      case 'mentions':
        add((h) => mentioned(h.pr, user(value)));
        break;
      case 'involves':
        add((h) => h.pr.author === user(value) || mentioned(h.pr, user(value)) || commented(h.pr, user(value)));
        break;
      case 'review-requested':
        add((h) => h.pr.state === 'open' && h.pr.requestedReviewers.includes(user(value)));
        break;
      case 'team-review-requested':
        add((h) => {
          const [org, slug] = value.split('/');
          return h.pr.state === 'open' && h.repo.org === org && h.pr.requestedTeams.includes(slug ?? '');
        });
        break;
      case 'repo':
        scopes.push({ kind: 'repo', value });
        break;
      case 'org':
      case 'user':
        scopes.push({ kind: 'owner', value });
        break;
      case 'updated': {
        const r = /^(>=|>|<=|<)(\d{4}-\d{2}-\d{2}(?:T\d{2}:\d{2}:\d{2}Z)?)$/.exec(value);
        if (r?.[1] === undefined || r[2] === undefined) return { error: `The search contains an invalid "updated:" value "${value}".` };
        const [, op, when] = r as unknown as [string, string, string];
        const at = Date.parse(when);
        add((h) => {
          const t = Date.parse(h.pr.updatedAt);
          return op === '>=' ? t >= at : op === '>' ? t > at : op === '<=' ? t <= at : t < at;
        });
        break;
      }
      default:
        return { error: `The search contains an unknown qualifier "${key}:".` };
    }
  }
  if (!isPr) return { hits: [] };
  const inScope = (r: WorldRepo): boolean => scopes.length === 0 || scopes.some((s) => (s.kind === 'repo' ? r.fullName === s.value : r.org === s.value));
  const hits = world.repos.filter(inScope).flatMap((repo) => repo.prs.map((pr) => ({ repo, pr })));
  return { hits: hits.filter((h) => tests.every((t) => t(h))) };
}
