import type { ChangeSource, InvolvementHit, InvolvementReason, PrKey } from '@prdash/contracts';
import { ConnectorFailure } from '../../domain/errors.js';
import type { AdoClient } from './client.js';
import { isName } from './names.js';
import { lastActivity, prKeyOf, readIterations, readThreads, type Log, type Pr } from './pull-request.js';
import { PrList, RepoList, TeamList, parseResponse } from './schema.js';

/**
 * The searches of the Azure DevOps connector (F01 T011): the pull requests the user is involved in, and the hints that say
 * which PRs changed. Azure DevOps has no PR search across organisations and no "updated since" filter, so both read the
 * PRs of the scopes they are given and no others, and take what they need from each PR's own threads.
 */

export interface SearchDeps { client: AdoClient; prefix: string; me: () => Promise<string>; log: Log & { info(msg: string, f?: Record<string, unknown>): void } }

/** A scope to read: a whole project, or one repository in it. */
export interface Target { project: string; repo?: string }

/** `ado:<host>/<Project>` and `ado:<host>/<Project>/<repo>` scopes as targets; a project covers its repositories. Others are ignored. */
export function targetsOf(prefix: string, scopes: readonly string[]): Target[] {
  const projects = new Set<string>();
  const repos = new Map<string, Target>();
  for (const scope of scopes) {
    if (!scope.startsWith(prefix)) continue;
    const parts = scope.slice(prefix.length).split('/');
    if (!parts.every(isName)) continue;
    if (parts.length === 1) projects.add(parts[0] as string);
    else if (parts.length === 2) repos.set(scope, { project: parts[0] as string, repo: parts[1] as string });
  }
  return [...[...projects].map((project): Target => ({ project })), ...[...repos.values()].filter((t) => !projects.has(t.project))];
}

const CONCURRENCY = 4;

/**
 * What to read for the scopes a poll is given, leaving out what the user excluded (F01 US4). A repository named and excluded is
 * dropped, a project excluded whole is dropped, and a project given whole with something under it excluded is read repository by
 * repository (its repositories are listed once, and the excluded ones left out), so no request asks about what was left out. A
 * project with nothing under it excluded is read whole, as before.
 */
export async function targetsExcluding(d: SearchDeps, scopes: readonly string[], excluded: readonly string[], signal: AbortSignal): Promise<Target[]> {
  const out: Target[] = [];
  const left = excluded.map((k) => k.toLowerCase());
  const is = (key: string): boolean => left.some((k) => k === key.toLowerCase());
  const below = (key: string): boolean => left.some((k) => k.startsWith(`${key.toLowerCase()}/`));
  for (const t of targetsOf(d.prefix, scopes)) {
    if (signal.aborted) return out;
    const project = `${d.prefix}${t.project}`;
    if (is(project)) continue;
    if (t.repo !== undefined) {
      if (!is(`${project}/${t.repo}`)) out.push(t);
      continue;
    }
    if (!below(project)) {
      out.push(t);
      continue;
    }
    try {
      const body = await (await d.client.get('/git/repositories', { project: t.project, what: `the repositories of ${t.project}` })).json();
      for (const r of parseResponse(RepoList, `the repository list of ${t.project}`, body).value) {
        if (r.isDisabled !== true && isName(r.name) && !is(`${project}/${r.name}`)) out.push({ project: t.project, repo: r.name });
      }
    } catch (e) {
      if (e instanceof ConnectorFailure && SKIPPED.has(e.code)) {
        d.log.info('ado.search.skipped', { project: t.project, code: e.code });
        continue;
      }
      throw e;
    }
  }
  return out;
}
const SKIPPED = new Set(['not-found', 'no-access']);
const enc = encodeURIComponent;

async function* listPrs(d: SearchDeps, t: Target, criteria: Record<string, string>, signal: AbortSignal, what: string): AsyncIterable<Pr> {
  const path = t.repo === undefined ? '/git/pullrequests' : `/git/repositories/${enc(t.repo)}/pullrequests`;
  try {
    for await (const page of d.client.skipPages(path, { project: t.project, query: criteria, signal, what })) {
      for (const pr of parseResponse(PrList, what, page).value) yield pr;
    }
  } catch (e) {
    // A project or repository that is gone, or no longer readable, does not stop the others: discovery says what happened to it.
    if (e instanceof ConnectorFailure && SKIPPED.has(e.code)) {
      d.log.info('ado.search.skipped', { project: t.project, code: e.code });
      return;
    }
    throw e;
  }
}

/** `fn` over `items`, a few at a time, in order; stops starting new ones once aborted. */
async function mapLimit<T, R>(items: readonly T[], signal: AbortSignal, fn: (item: T) => Promise<R>): Promise<(R | undefined)[]> {
  const out: (R | undefined)[] = new Array<R | undefined>(items.length).fill(undefined);
  let next = 0;
  const worker = async (): Promise<void> => {
    while (next < items.length && !signal.aborted) {
      const i = next++;
      out[i] = await fn(items[i] as T);
    }
  };
  await Promise.all(Array.from({ length: Math.min(CONCURRENCY, items.length) }, worker));
  return out;
}

const ref = (pr: Pr): { project: string; repo: string; id: number } => ({ project: pr.repository.project.id, repo: pr.repository.id, id: pr.pullRequestId });
const label = (pr: Pr): string => `pull request ${pr.repository.project.name}/${pr.repository.name}!${pr.pullRequestId}`;
const iso = (ms: number): string => new Date(ms).toISOString().replace(/\.\d{3}Z$/, 'Z');
const escape = (s: string): string => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

async function myTeams(d: SearchDeps, project: string, signal: AbortSignal): Promise<string[]> {
  const ids: string[] = [];
  try {
    for await (const page of d.client.skipPages(`/projects/${enc(project)}/teams`, { query: { $mine: 'true' }, what: `your teams in ${project}`, signal })) {
      ids.push(...parseResponse(TeamList, `your teams in ${project}`, page).value.map((t) => t.id));
    }
  } catch (e) {
    if (e instanceof ConnectorFailure && SKIPPED.has(e.code)) return [];
    throw e;
  }
  return ids;
}

/**
 * The open PRs in the scopes the user is involved in, with why: asked to review (directly, or through a team they belong
 * to), the author, mentioned in a thread (`@<their id>`), or having written a comment. The first three come from the
 * platform's own reviewer and creator searches; the last two from reading the threads of the open PRs in the scopes.
 */
export async function* involvement(d: SearchDeps, scopes: readonly string[], signal: AbortSignal, excluded: readonly string[] = []): AsyncIterable<InvolvementHit> {
  const targets = await targetsExcluding(d, scopes, excluded, signal);
  if (targets.length === 0 || signal.aborted) return;
  const me = await d.me();
  const mention = new RegExp(`@<${escape(me)}>`, 'i');

  const open = new Map<PrKey, Pr>();
  const hits = new Map<PrKey, Set<InvolvementReason>>();
  const reason = (key: PrKey, r: InvolvementReason): void => void (hits.get(key) ?? hits.set(key, new Set()).get(key))?.add(r);

  for (const t of targets) {
    if (signal.aborted) return;
    for await (const pr of listPrs(d, t, { 'searchCriteria.status': 'active' }, signal, 'the open pull requests')) open.set(prKeyOf(d.prefix, pr), pr);
    const searches: [InvolvementReason, Record<string, string>][] = [
      ['review-requested', { 'searchCriteria.reviewerId': me }],
      ['author', { 'searchCriteria.creatorId': me }],
      ...(await myTeams(d, t.project, signal)).map((id): [InvolvementReason, Record<string, string>] => ['team-review-requested', { 'searchCriteria.reviewerId': id }]),
    ];
    for (const [r, criteria] of searches) {
      for await (const pr of listPrs(d, t, { 'searchCriteria.status': 'active', ...criteria }, signal, `the ${r} search`)) {
        const key = prKeyOf(d.prefix, pr);
        if (!open.has(key)) open.set(key, pr);
        reason(key, r);
      }
    }
  }

  const keys = [...open.keys()];
  const scanned = await mapLimit(keys, signal, async (key) => {
    const pr = open.get(key) as Pr;
    const threads = await readThreads(d.client, ref(pr), label(pr), signal);
    const comments = threads.filter((t) => t.isDeleted !== true).flatMap((t) => t.comments ?? []).filter((c) => c.isDeleted !== true && String(c.commentType ?? '').toLowerCase() !== 'system' && c.commentType !== 3);
    return {
      // Pushes are not read here (the hint carries the exact time): the thread each push leaves is.
      updatedAt: lastActivity(pr, [], threads),
      mentioned: comments.some((c) => mention.test(c.content ?? '')),
      wrote: comments.some((c) => c.author?.id.toLowerCase() === me.toLowerCase()),
    };
  });
  if (signal.aborted) return;
  keys.forEach((key, i) => {
    const s = scanned[i];
    if (s?.mentioned === true) reason(key, 'mentioned');
    if (s?.wrote === true) reason(key, 'involved');
  });
  for (const [i, key] of keys.entries()) {
    const reasons = hits.get(key);
    if (reasons === undefined || reasons.size === 0) continue;
    const pr = open.get(key) as Pr;
    yield { prKey: key, reasons: [...reasons], updatedAt: scanned[i]?.updatedAt ?? lastActivity(pr, [], []) };
  }
}

/**
 * One `pr.updated` hint per PR changed since `since` (any state), or per open PR when there is no cursor, oldest first so a
 * read stopped by a limit resumes from the last update it reached. Azure DevOps cannot filter by update time, so every open
 * PR in the scopes has its iterations and threads read to find when it last changed; PRs closed since `since` come from the
 * platform's own closing-time filter.
 */
export function changeSource(d: SearchDeps, sourceId: string, scopes: readonly string[], since: number | undefined, excluded: readonly string[] = []): ChangeSource {
  return {
    sourceId,
    async *poll(signal) {
      const targets = await targetsExcluding(d, scopes, excluded, signal);
      if (targets.length === 0 || signal.aborted) return;
      const candidates = new Map<PrKey, Pr>();
      for (const t of targets) {
        if (signal.aborted) return;
        for await (const pr of listPrs(d, t, { 'searchCriteria.status': 'active' }, signal, 'the open pull requests')) candidates.set(prKeyOf(d.prefix, pr), pr);
        if (since === undefined) continue;
        // The closing filter takes whole seconds: round down, so a PR closed within the cursor's second is not missed (sync dedupes by key).
        const minTime = iso(Math.floor(since / 1000) * 1000);
        for (const status of ['completed', 'abandoned']) {
          const criteria = { 'searchCriteria.status': status, 'searchCriteria.minTime': minTime, 'searchCriteria.queryTimeRangeType': 'closed' };
          for await (const pr of listPrs(d, t, criteria, signal, `the ${status} pull requests`)) candidates.set(prKeyOf(d.prefix, pr), pr);
        }
      }
      const keys = [...candidates.keys()];
      const found = await mapLimit(keys, signal, async (key) => {
        const pr = candidates.get(key) as Pr;
        const [iterations, threads] = await Promise.all([readIterations(d.client, ref(pr), label(pr), signal), readThreads(d.client, ref(pr), label(pr), signal)]);
        return { prKey: key, updatedAt: lastActivity(pr, iterations, threads) };
      });
      if (signal.aborted) return;
      const changed = found.filter((f): f is { prKey: PrKey; updatedAt: number } => f !== undefined && (since === undefined || f.updatedAt >= since));
      changed.sort((a, b) => a.updatedAt - b.updatedAt || (a.prKey < b.prKey ? -1 : 1));
      const emitted = new Set<string>();
      for (const f of changed) {
        const eventKey = `upd:${f.prKey}:${f.updatedAt}`;
        if (emitted.has(eventKey)) continue;
        emitted.add(eventKey);
        yield { sourceId, eventKey, kind: 'pr.updated', prKey: f.prKey, platformAt: f.updatedAt, backfill: since === undefined, payload: {} };
      }
    },
  };
}
