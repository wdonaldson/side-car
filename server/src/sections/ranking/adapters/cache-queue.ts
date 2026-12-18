// The queue's real read port (F02 T020, plan D5a): rows from the PR cache that sync keeps, for the person signed in on each
// source. It reads what F01 holds, and who wrote a PR and its risk tier from the engine's facts (F04: `facts.provenance` and
// `facts.risk`), never a guess of its own. Whatever F07 (replies, new commits) and F14 (team p75) will supply is
// marked unknown, never guessed, never zero and never a good state; the scorer and the views leave an unknown out and say so.
// Nothing here writes, and nothing from a PR (a title, a comment) is logged.

import type { CachedPullRequest, FactSnapshot, Principal, PrKey, PullRequestDetail, SourceStore } from '@prdash/contracts';
import { QUEUE_RISKS, type QueueAuthor, type QueueItem } from '@prdash/shared';
import { webUrlOf } from '../../connectors/index.js';
import type { Logger } from '@prdash/core';
import { countReadiness, currentFiles, fileKind, readinessOf } from '../../facts/index.js';
import { activeMsBetween, type Window } from '../../settings/index.js';
import { mentions, type IdentityReader, type SourceIdentityView, type VisiblePrs } from '../../sync/index.js';
import type { QueueReadPort, QueueRecord } from '../domain/queue.js';
import { rowFromReadiness } from '../domain/readiness-row.js';
import type { ReviewFacts } from '../domain/views.js';
import { withHeldTo } from '../domain/p75.js';

const HOUR = 3_600_000;
/** What the search index may match from a PR's comments: a bounded amount, never sent to a client. */
const SEARCH_TEXT_MAX = 4000;

/** What the engine's fact providers say about one cached PR: who wrote it and how risky it is are theirs to say, not this port's. */
export interface EngineFacts {
  /** The facts of one cached PR (`facts.pr`, `facts.provenance`, `facts.risk` and what they read) at the scope of its repository. The PR is handed over, already read, so the providers do not read it again. */
  read(cached: CachedPullRequest, who: Principal): Promise<Pick<FactSnapshot, 'get'>>;
  /** A number that changes when anything those facts depend on does (the criteria in force), so an answer kept for a PR is let go. */
  version(): number;
  /** The name a person gave a risk rule (`then.rule`), for the words "from <rule>"; the rule's id when it has none. */
  ruleName?(who: Principal, scopeKey: string, ruleId: string): Promise<string | undefined>;
  /** The display name of a directory person, for the accountable human of an agent PR a linked account stands for. */
  personName?(personId: string): Promise<string | undefined>;
}

export interface CacheQueueDeps {
  /** The cache as everything else reads it: a repo the user excluded is not there. */
  prs: Pick<VisiblePrs, 'list' | 'get'>;
  sources: Pick<SourceStore, 'list'>;
  /** Who the user is on each source, and the teams and groups they are in. */
  identities: IdentityReader;
  /** Author type, accountable human and risk tier, as the engine's providers give them. */
  engineFacts: EngineFacts;
  /** The size budget in force for a repo scope (the resolved `ranking.sizeBudget`). */
  sizeBudgetFor(who: Principal, scopeKey: string): Promise<number>;
  /** The Global default p75 in working hours (AC-F02-2.4); there is no per-team p75 until F14. */
  defaultP75Hours(who: Principal): Promise<number>;
  /** The active-hours window a wait is counted in: waits and p75 are working hours (AC-F00-9.5). */
  workingWindow(who: Principal): Promise<Window>;
  now: () => number;
  /** Where `prdash:facts:readiness` goes: one line per read of the list, counts only. Default: nowhere. */
  readinessLog?: Logger;
}

type Me = SourceIdentityView;

/** The changed lines of a PR's files; unknown for both when any file has no count (a platform that gives none), never a partial sum or zero. */
function linesOf(files: readonly { additions?: number; deletions?: number }[]): { added: number | 'unknown'; deleted: number | 'unknown' } {
  if (files.some((f) => f.additions === undefined || f.deletions === undefined)) return { added: 'unknown', deleted: 'unknown' };
  return { added: files.reduce((n, f) => n + (f.additions ?? 0), 0), deleted: files.reduce((n, f) => n + (f.deletions ?? 0), 0) };
}

const orgOf = (repo: string): string => repo.split('/')[0] ?? repo;

/** The name of whoever the accountable-human fact points at: a directory person, or an account of this PR (its author or an assignee). */
async function nameOfRef(ref: string, sourceId: string, detail: PullRequestDetail, personName: EngineFacts['personName']): Promise<string | undefined> {
  for (const a of [detail.author, ...(detail.assignees ?? [])]) if (ref === `acct:${sourceId}:${a.platformUserId}`) return a.displayName ?? a.login;
  return ref.startsWith('acct:') ? undefined : await personName?.(ref);
}

/** Who wrote it, from `author.type`, `author.agentName` and `author.accountableHuman`: unknown stays unknown, never a person. */
async function authorOf(detail: PullRequestDetail, sourceId: string, facts: Pick<FactSnapshot, 'get'>, personName: EngineFacts['personName']): Promise<QueueAuthor> {
  const { author } = detail;
  const name = author.displayName ?? author.login;
  const type = facts.get('author.type');
  if (type === 'human') return { kind: 'human', name };
  if (type === 'bot') return { kind: 'bot', name };
  if (type !== 'agent') return { kind: 'unknown', name };
  const named = facts.get('author.agentName');
  const agent = typeof named === 'string' && named.trim() !== '' ? named : name;
  const owner = facts.get('author.accountableHuman');
  if (owner === '') return { kind: 'agent', agent };
  const directedBy = typeof owner === 'string' && owner !== 'unknown' ? await nameOfRef(owner, sourceId, detail, personName) : undefined;
  // Someone is accountable but the name cannot be read, or the fact is not known: the owner is not known, which is not "no owner".
  return directedBy === undefined ? { kind: 'agent', agent, ownerUnknown: true } : { kind: 'agent', agent, directedBy };
}

/** The tier `facts.risk` gave, and the rule and path it came from; unknown when no rule applies or one could not be judged. */
async function riskOf(facts: Pick<FactSnapshot, 'get'>, ruleName: (id: string) => Promise<string | undefined>): Promise<Pick<QueueItem, 'risk' | 'riskFrom' | 'riskRule' | 'riskPath'>> {
  const tier = facts.get('risk.tier');
  const risk = QUEUE_RISKS.find((r) => r === tier);
  if (risk === undefined) return { risk: 'unknown', riskFrom: 'no risk rule gives it a tier, or one could not be judged' };
  const rule = facts.get('risk.ruleMatched');
  const path = facts.get('risk.matchedPath');
  const ruleText = typeof rule === 'string' && rule !== 'unknown' ? ((await ruleName(rule)) ?? rule) : 'a risk rule';
  // A fact the PR has no value for reads as the text "unknown": a rule that matched on content, not on a path, names no path.
  const matched = typeof path === 'string' && path !== 'unknown' ? path : undefined;
  return { risk, riskFrom: matched === undefined ? ruleText : `${ruleText}, on ${matched}`, riskRule: ruleText, ...(matched === undefined ? {} : { riskPath: matched }) };
}

function factsOf(detail: PullRequestDetail, me: Me | undefined): ReviewFacts {
  const lastPushAt = detail.revisions.reduce((t, r) => Math.max(t, r.pushedAt), 0) || detail.updatedAt;
  if (me === undefined) return { requestedMe: false, requestedTeam: false, lastPushAt, mentionsMe: false, authoredByMe: false };
  const account = { platformUserId: me.identity.platformUserId, login: me.identity.login };
  const mine = (ref: { platformUserId: string; login: string }): boolean => ref.platformUserId === account.platformUserId || ref.login.toLowerCase() === account.login.toLowerCase();
  const myRequest = detail.reviewers.find((r) => r.kind === 'account' && (r.reviewerRef === account.platformUserId || r.login.toLowerCase() === account.login.toLowerCase()));
  const myGroups = new Set(me.groups.flatMap((g) => [g.groupRef, g.name.toLowerCase()]));
  const requestedTeam = detail.reviewers.some((r) => r.kind !== 'account' && (myGroups.has(r.reviewerRef) || myGroups.has(r.login.toLowerCase())));
  // My latest response: a vote that says something (a bare "waiting" or "none" does not), or a comment I wrote.
  const votes = detail.votes.filter((v) => v.reviewerRef === account.platformUserId && v.value !== 'none' && v.value !== 'waiting').map((v) => v.votedAt);
  const comments = detail.threads.flatMap((t) => t.comments).filter((c) => mine(c.author));
  const myLastResponseAt = [...votes, ...comments.map((c) => c.createdAt)].reduce<number | undefined>((a, t) => (a === undefined || t > a ? t : a), undefined);
  const answeredAt = myLastResponseAt ?? 0;
  const mentionsMe = detail.threads.some((t) => t.comments.some((c) => !mine(c.author) && c.createdAt > answeredAt && mentions(c.body, account)));
  return {
    requestedMe: myRequest !== undefined,
    requestedTeam,
    lastPushAt,
    ...(myRequest?.requestedAt === undefined ? {} : { reRequestedAt: myRequest.requestedAt }),
    ...(myLastResponseAt === undefined ? {} : { myLastResponseAt }),
    mentionsMe,
    authoredByMe: mine(detail.author),
  };
}

/** What one cached PR becomes before the clock and the Global default are applied: it changes only when the PR, who I am, or its size budget does. */
interface Derived {
  /** The version of what the engine's facts depend on, when they were read. */
  engine: number;
  fetchedAt: number;
  updatedAt: number;
  /** Who I am on the source and the groups I am in, as they were when this was worked out. */
  who: string;
  budget: number;
  waitSince: number;
  record: QueueRecord;
}

/** A change to who I am on a source (the account, its observation time, the groups and when they were seen) makes a PR's facts stale. */
const whoKey = (me: Me | undefined): string => (me === undefined ? '-' : `${me.identity.platformUserId}@${String(me.identity.observedAt)}|${me.groups.map((g) => `${g.groupRef}@${String(g.observedAt)}`).join(',')}`);

/**
 * Reading a PR in full is the dear part (a cached PR is a few dozen kilobytes of files, threads and checks), and nearly all of them
 * are unchanged between two reads of the list. So what a PR works out to is kept, stamped with the cache row's fetch and update times,
 * who I am and the size budget, and a read takes the kept answer when all four still match: only the wait, which moves with the
 * clock, and the default p75 are worked out afresh (F02 T045, #611). Nothing is kept for a PR that has left the list.
 */
export function createCacheQueuePort(deps: CacheQueueDeps): QueueReadPort {
  const kept = new Map<string, Derived>();
  return {
    async list(who) {
      const [listed, sources, identities, defaultP75, window] = await Promise.all([deps.prs.list({ state: 'open' }), deps.sources.list(who.id), deps.identities.read(who.id), deps.defaultP75Hours(who), deps.workingWindow(who)]);
      const sourceById = new Map(sources.map((s) => [s.id, s]));
      const meBySource = new Map(identities.map((i) => [i.source.id, i]));
      const whoBySource = new Map(identities.map((i) => [i.source.id, whoKey(i)]));
      const budgets = new Map<string, number>();
      const budgetOf = async (scopeKey: string): Promise<number> => {
        const had = budgets.get(scopeKey);
        if (had !== undefined) return had;
        const value = await deps.sizeBudgetFor(who, scopeKey);
        budgets.set(scopeKey, value);
        return value;
      };
      const now = deps.now();
      const engineVersion = deps.engineFacts.version();
      const out: QueueRecord[] = [];
      const present = new Set<string>();
      for (const row of listed) {
        const source = sourceById.get(row.sourceId);
        if (source === undefined) continue;
        const budget = await budgetOf(row.scopeKey);
        const whoNow = whoBySource.get(row.sourceId) ?? '-';
        let derived = kept.get(row.prKey);
        if (derived === undefined || derived.fetchedAt !== row.fetchedAt || derived.updatedAt !== row.updatedAt || derived.who !== whoNow || derived.budget !== budget || derived.engine !== engineVersion) {
          const cached: CachedPullRequest | undefined = await deps.prs.get(row.prKey as PrKey);
          if (cached === undefined) continue;
          const { detail } = cached;
          if (detail.title.trim() === '') continue;
          const engineRead = await deps.engineFacts.read(cached, who);
          const risk = await riskOf(engineRead, async (id) => deps.engineFacts.ruleName?.(who, row.scopeKey, id));
          // The views read the tier of the row, so a row and the views that depend on it cannot differ.
          const facts: ReviewFacts = { ...factsOf(detail, meBySource.get(row.sourceId)), risk: risk.risk };
          const files = currentFiles(detail);
          const comments = detail.threads.flatMap((t) => t.comments.map((c) => c.body)).join('\n').slice(0, SEARCH_TEXT_MAX);
          const workItem = detail.workItems[0]?.ref;
          // One answer to "can this merge": the row, the facts, the views and the checklist all read it (plan P1).
          const readiness = readinessOf(detail);
          const author = await authorOf(detail, row.sourceId, engineRead, deps.engineFacts.personName);
          derived = {
            engine: engineVersion,
            fetchedAt: row.fetchedAt,
            updatedAt: row.updatedAt,
            who: whoNow,
            budget,
            waitSince: facts.reRequestedAt ?? detail.createdAt,
            record: {
              prKey: detail.prKey,
              source: source.platform,
              org: orgOf(detail.repo),
              repo: detail.repo,
              number: detail.number,
              title: detail.title,
              url: webUrlOf(source, detail.repo, detail.number),
              author,
              waitHours: 0,
              ...withHeldTo(undefined, defaultP75),
              size: { ...linesOf(files), files: files.length, budget },
              ...risk,
              ai: { state: 'not-run' },
              ...rowFromReadiness(readiness),
              readiness,
              newCommits: 'unknown',
              repliesWaiting: 'unknown',
              ...(workItem === undefined ? {} : { workItem }),
              ...(detail.draft ? { draft: true } : {}),
              // Scored by the queue with the weights in force (`createQueue`), not here.
              score: 0,
              factors: [],
              facts,
              // What each changed file is, from its path: the fast path and the risk tiers read these (F17 T045).
              files: files.map((f) => ({ path: f.path, kind: fileKind(f.path), status: f.status })),
              ...(comments === '' ? {} : { searchText: comments }),
            },
          };
          kept.set(row.prKey, derived);
        }
        present.add(row.prKey);
        out.push({ ...derived.record, ...withHeldTo(undefined, defaultP75), waitHours: activeMsBetween(derived.waitSince, now, window) / HOUR });
      }
      for (const key of kept.keys()) if (!present.has(key)) kept.delete(key);
      // How the rows came out, by state and by cause: counts only, never a PR key, a title or a check name (Constitution XI).
      deps.readinessLog?.info('readiness.read', { ...countReadiness(out.map((r) => r.readiness)) });
      return out;
    },
  };
}
