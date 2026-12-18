import type { ChangeSource, InvolvementHit, InvolvementReason, PrKey } from '@prdash/contracts';
import type { TrailerMemory } from '../../domain/trailers.js';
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

export interface SearchDeps {
  client: AdoClient;
  prefix: string;
  me: () => Promise<string>;
  log: Log & { info(msg: string, f?: Record<string, unknown>): void };
  now: () => number;
  /** What earlier polls of this source learned (F01 T053). Lives as long as the connector; losing it only costs one full read. */
  memory: PollMemory;
}

/**
 * The longest a PR that did not move (by the PR list's own fields) goes without its threads being read. Azure DevOps has no "updated
 * since" filter on a PR or its threads, and the published PR fields change on a push (`lastMergeSourceCommit`, `mergeStatus`), a vote
 * (`reviewers`), a label, a title, a description, a draft flag or a status, but never on a comment. So a comment on a PR that did not
 * otherwise move can wait this long, plus the poll interval, before it is seen. Each PR's own turn is spread over the window so
 * the reads do not arrive together.
 */
export const THREAD_MAX_AGE_MS = 15 * 60_000;

/**
 * How far behind its cursor sync polls (`since` is the cursor minus this): sync's `DEFAULT_OVERLAP_MS`, which a test through the
 * real cycle holds this equal to. A poll's `since` plus this is therefore the cursor, which says what sync has stored.
 */
export const SYNC_OVERLAP_MS = 5 * 60_000;

/** What one read of a PR's threads (and, on a push, its iterations) said, kept until the PR moves or its turn comes. */
interface PrFacts {
  /** The PR list's own fields that change when the PR moves. */
  fingerprint: string;
  /** The head commit the iterations were read at. */
  head: string;
  readAt: number;
  /** When it was last active, by its threads and iterations. */
  activityAt: number;
  iterationAt: number;
  mentioned: boolean;
  wrote: boolean;
  /** A read found this PR changed (or new to this memory) and no hint carries that yet: the next poll gives it a time. */
  owed: boolean;
  /**
   * The time of the hint that carries the change, strictly after the cursor of the poll that found it. The hint is sent at every
   * poll until a poll's cursor has reached it: that is sync saying it stored the PR (sync moves the cursor to the newest hint when a
   * cycle reads them all, and stops one millisecond short of the first it did not read; a cycle that fails or stops early leaves the
   * cursor behind, so the hint comes again).
   */
  pendingAt: number | undefined;
}

export interface PollMemory {
  /** Who the facts are about: a different user starts again. */
  me: string | undefined;
  prs: Map<PrKey, PrFacts>;
  /** The open-PR list of a scope, shared by the two reads of one cycle for a minute. */
  lists: Map<string, { at: number; prs: Pr[] }>;
  /** The trailer lines of each PR's commits, by the head they were read at (F04). */
  trailers: TrailerMemory;
}

export const createPollMemory = (): PollMemory => ({ me: undefined, prs: new Map(), lists: new Map(), trailers: new Map() });

const LIST_SHARED_MS = 60_000;

/** The fields of a PR list entry that move when the PR does (a comment is not one of them). */
function fingerprintOf(pr: Pr): string {
  const reviewers = [...(pr.reviewers ?? [])].map((r) => `${r.id}:${r.vote}:${r.hasDeclined === true ? 1 : 0}:${r.isRequired === true ? 1 : 0}`).sort().join(',');
  const labels = [...(pr.labels ?? [])].map((l) => `${l.name}:${l.active === false ? 0 : 1}`).sort().join(',');
  return [pr.status, pr.closedDate ?? '', pr.isDraft === true ? 'draft' : '', pr.mergeStatus ?? '', pr.lastMergeSourceCommit?.commitId ?? '', pr.title, pr.description ?? '', reviewers, labels].join('|');
}

/** 0 up to 1, the same for the same key: where in the window this PR's turn falls. */
function spread(key: string): number {
  let h = 0;
  for (let i = 0; i < key.length; i += 1) h = (h * 31 + key.charCodeAt(i)) >>> 0;
  return (h % 1000) / 1000;
}

type Facts = PrFacts;

/**
 * What the threads of a PR say, read when the PR moved or its turn has come and otherwise remembered. One read serves the change
 * hints and the involvement of the same cycle. A push (a new head commit) also reads the iterations, whose times the hint carries.
 */
async function factsOf(d: SearchDeps, key: PrKey, pr: Pr, me: string, mention: RegExp, signal: AbortSignal, since?: number): Promise<Facts> {
  const fingerprint = fingerprintOf(pr);
  const head = pr.lastMergeSourceCommit?.commitId ?? '';
  const held = d.memory.prs.get(key);
  const t = d.now();
  // A PR that is not open (a closed-since candidate) has no more thread to read: the change is its closing, which its own dates say.
  // Reading its threads would be a request about a PR that left the queue (F02 T025: a closed PR is not polled).
  if (pr.status !== 'active') {
    return { fingerprint, head, readAt: t, iterationAt: 0, activityAt: lastActivity(pr, [], []), mentioned: false, wrote: false, owed: false, pendingAt: undefined };
  }
  // A turn comes between a quarter and the whole of the window after the last read, so the worst wait is the window.
  if (held !== undefined && held.fingerprint === fingerprint && t - held.readAt < THREAD_MAX_AGE_MS * (0.25 + 0.75 * spread(key))) return held;
  const pushed = held === undefined || held.head !== head;
  const [iterations, threads] = await Promise.all([
    pushed ? readIterations(d.client, ref(pr), label(pr), signal) : Promise.resolve([]),
    readThreads(d.client, ref(pr), label(pr), signal),
  ]);
  const comments = threads.filter((x) => x.isDeleted !== true).flatMap((x) => x.comments ?? []).filter((c) => c.isDeleted !== true && String(c.commentType ?? '').toLowerCase() !== 'system' && c.commentType !== 3);
  const iterationAt = pushed ? Math.max(0, ...iterations.flatMap((i) => [Date.parse(i.createdDate), i.updatedDate === undefined ? 0 : Date.parse(i.updatedDate)]).filter((x) => !Number.isNaN(x))) : held.iterationAt;
  const facts: PrFacts = {
    fingerprint, head, readAt: t, iterationAt,
    activityAt: Math.max(lastActivity(pr, [], threads), iterationAt),
    mentioned: comments.some((c) => mention.test(c.content ?? '')),
    wrote: comments.some((c) => c.author?.id.toLowerCase() === me.toLowerCase()),
    owed: false,
    pendingAt: held?.pendingAt,
  };
  // What the read found that the memory did not have. The hint cannot rest on a time the cursor may already be past: a thread
  // read late shows a comment older than the cursor, and a label, a vote or a title leaves no time at all. A PR this memory has
  // never read (a restart, a new PR) is owed one if it was active within the window a lost memory could have missed (older than
  // that, an earlier poll saw it, or the poll has no cursor and hints every open PR).
  const news = held === undefined ? since !== undefined && facts.activityAt >= since - THREAD_MAX_AGE_MS : held.fingerprint !== fingerprint || held.head !== head || held.activityAt !== facts.activityAt || held.mentioned !== facts.mentioned || held.wrote !== facts.wrote;
  facts.owed = (held?.owed ?? false) || (news && held?.pendingAt === undefined);
  if (signal.aborted) return facts;
  d.memory.prs.set(key, facts);
  return facts;
}

/** A different user (a new credential) starts the memory again: what one user mentioned or wrote says nothing of another. */
function rememberMe(d: SearchDeps, me: string): void {
  if (d.memory.me === me) return;
  d.memory.prs.clear();
  d.memory.me = me;
}

/** Forgets the PRs a poll no longer lists (closed, or out of scope), so the memory is as big as the open PRs and no more. */
function keepOnly(d: SearchDeps, listed: ReadonlySet<PrKey>): void {
  for (const k of d.memory.prs.keys()) if (!listed.has(k)) d.memory.prs.delete(k);
}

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

/** The open PRs of a target, read once for the two reads of one cycle: the second reader, within a minute, takes the first one's list. */
async function openPrs(d: SearchDeps, t: Target, signal: AbortSignal): Promise<Pr[]> {
  const k = `${t.project}/${t.repo ?? ''}`;
  const held = d.memory.lists.get(k);
  if (held !== undefined && d.now() - held.at < LIST_SHARED_MS) return held.prs;
  const prs: Pr[] = [];
  for await (const pr of listPrs(d, t, { 'searchCriteria.status': 'active' }, signal, 'the open pull requests')) prs.push(pr);
  if (!signal.aborted) d.memory.lists.set(k, { at: d.now(), prs });
  return prs;
}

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
  rememberMe(d, me);

  const open = new Map<PrKey, Pr>();
  const hits = new Map<PrKey, Set<InvolvementReason>>();
  const reason = (key: PrKey, r: InvolvementReason): void => void (hits.get(key) ?? hits.set(key, new Set()).get(key))?.add(r);

  const teamsOf = new Map<string, Promise<string[]>>();
  for (const t of targets) {
    if (signal.aborted) return;
    for (const pr of await openPrs(d, t, signal)) open.set(prKeyOf(d.prefix, pr), pr);
    // A project's teams are asked once, not once for each of its repositories.
    const teams = await (teamsOf.get(t.project) ?? teamsOf.set(t.project, myTeams(d, t.project, signal)).get(t.project) as Promise<string[]>);
    const searches: [InvolvementReason, Record<string, string>][] = [
      ['review-requested', { 'searchCriteria.reviewerId': me }],
      ['author', { 'searchCriteria.creatorId': me }],
      ...teams.map((id): [InvolvementReason, Record<string, string>] => ['team-review-requested', { 'searchCriteria.reviewerId': id }]),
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
  const scanned = await mapLimit(keys, signal, (key) => factsOf(d, key, open.get(key) as Pr, me, mention, signal));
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
    yield { prKey: key, reasons: [...reasons], updatedAt: scanned[i]?.activityAt ?? lastActivity(pr, [], []) };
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
        for (const pr of await openPrs(d, t, signal)) candidates.set(prKeyOf(d.prefix, pr), pr);
        if (since === undefined) continue;
        // The closing filter takes whole seconds: round down, so a PR closed within the cursor's second is not missed (sync dedupes by key).
        const minTime = iso(Math.floor(since / 1000) * 1000);
        for (const status of ['completed', 'abandoned']) {
          const criteria = { 'searchCriteria.status': status, 'searchCriteria.minTime': minTime, 'searchCriteria.queryTimeRangeType': 'closed' };
          for await (const pr of listPrs(d, t, criteria, signal, `the ${status} pull requests`)) candidates.set(prKeyOf(d.prefix, pr), pr);
        }
      }
      const keys = [...candidates.keys()];
      const me = await d.me();
      const mention = new RegExp(`@<${escape(me)}>`, 'i');
      rememberMe(d, me);
      // A PR whose hint sync has stored (the cursor is past it) is owed nothing more.
      if (since !== undefined) for (const f of d.memory.prs.values()) if (f.pendingAt !== undefined && since + SYNC_OVERLAP_MS >= f.pendingAt) f.pendingAt = undefined;
      const found = await mapLimit(keys, signal, async (key) => ({ prKey: key, facts: await factsOf(d, key, candidates.get(key) as Pr, me, mention, signal, since) }));
      if (!signal.aborted) keepOnly(d, new Set(keys));
      if (signal.aborted) return;
      const read = found.filter((f): f is { prKey: PrKey; facts: Facts } => f !== undefined);
      // What the reads found gets a time after the cursor, in an order that tells, from the cursor of a later poll, which of them
      // sync stored: a cycle that stopped part way leaves the cursor at the first it did not reach.
      const base = Math.max(d.now(), since === undefined ? 0 : since + SYNC_OVERLAP_MS, ...read.map((f) => f.facts.activityAt));
      let n = 0;
      for (const f of read.filter((x) => x.facts.owed).sort((a, b) => (a.prKey < b.prKey ? -1 : 1))) {
        n += 1;
        // A time of its own that is after the cursor, so sync's cursor says whether it stored it. A comment that is newer than the
        // cursor already has one: its own time.
        f.facts.pendingAt = since !== undefined && f.facts.activityAt > since + SYNC_OVERLAP_MS ? f.facts.activityAt : base + n;
        f.facts.owed = false;
      }
      const changed = read
        .filter((f) => since === undefined || f.facts.pendingAt !== undefined || f.facts.activityAt >= since)
        .map((f) => ({ prKey: f.prKey, updatedAt: Math.max(f.facts.activityAt, f.facts.pendingAt ?? 0) }));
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
