import type { ChangeEvent, ExternalEventKind, PrKey, PullRequestDetail } from '@prdash/contracts';

/**
 * The diff of a fetched PR against its stored snapshot, as change events (plan D5, data-model "Event keys"). Pure: no clock, no
 * storage, no logger. A cycle calls it inside the transaction that writes the PR and appends the result to the event log.
 *
 * Every key is built from a platform fact (an id, a platform time, a sha), never from the poll time or a counter. The log keeps
 * one row per (source, key), so a poll that runs twice, a snapshot that was lost, or two details that arrive in the other order
 * cannot record a change twice. The diff only decides what is worth looking at; the keys decide what is new.
 *
 * Events carry ids and flags, never text from the PR (a title, a body, a comment, a path).
 */

export type DerivedEvent = Omit<ChangeEvent, 'seq' | 'id' | 'ingestedAt'>;

/** An account of the user on this source: the ids and logins an `@` can name. */
export interface MeAccount {
  platformUserId: string;
  login: string;
}

export interface DeriveInput {
  sourceId: string;
  /** What the cache held before this fetch. Undefined: the PR has not been seen. */
  previous: PullRequestDetail | undefined;
  next: PullRequestDetail;
  /** The user's accounts on this source (`source_identity`): the mention test. */
  me: readonly MeAccount[];
  /** The source's first sync: everything is flagged `backfill` (it is history, not news) and a new PR is `pr.discovered`. */
  backfill: boolean;
}

type Payload = DerivedEvent['payload'];

/** A payload string is an id, not text: the log refuses one over 256 characters, and a refusal would roll back the whole PR. */
const clip = (s: string): string => (s.length > 200 ? s.slice(0, 200) : s);

const escapeRegExp = (s: string): string => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

/** An `@` of the account: `@login` (GitHub, Azure DevOps by name) or `@<id>` (Azure DevOps by id), not a longer login or an email address. */
export function mentions(text: string, account: MeAccount): boolean {
  const names = [account.login, `<${account.platformUserId}>`, account.platformUserId].filter((n) => n !== '').map(escapeRegExp);
  return new RegExp(`(?:^|[^\\w@.\\-])@(?:${names.join('|')})(?![\\w\\-])`, 'i').test(text);
}

export function deriveEvents(input: DeriveInput): DerivedEvent[] {
  const { sourceId, previous, next, me, backfill } = input;
  const out = new Map<string, DerivedEvent>();
  const emit = (kind: ExternalEventKind, eventKey: string, platformAt: number | undefined, payload: Payload = {}, prKey: PrKey = next.prKey): void => {
    if (out.has(eventKey)) return;
    out.set(eventKey, { sourceId, eventKey, kind, prKey, ...(platformAt === undefined ? {} : { platformAt }), backfill, payload });
  };

  if (previous === undefined) {
    // First sight. History is not news: a source's first sync records the PR as discovered, a later one as opened. What was said
    // on it before is in the cache; only what changes from now on is an event.
    if (backfill) emit('pr.discovered', `disc:${next.prKey}`, next.updatedAt, { platformId: next.platformId });
    else {
      emit('pr.opened', `open:${next.platformId}`, next.createdAt, { authorId: next.author.platformUserId, draft: next.draft });
      stateChange(undefined, next, emit);
    }
    return [...out.values()];
  }

  if (previous.prKey !== next.prKey) emit('pr.moved', `moved:${next.platformId}:${next.prKey}`, next.updatedAt, { from: previous.prKey });
  stateChange(previous, next, emit);
  fieldChanges(previous, next, emit);
  revisionChanges(previous, next, emit);
  threadChanges(previous, next, me, emit);
  reviewerChanges(previous, next, emit);
  voteChanges(previous, next, emit);
  checkChanges(previous, next, emit);
  policyChanges(previous, next, emit);
  return [...out.values()];
}

type Emit = (kind: ExternalEventKind, eventKey: string, platformAt: number | undefined, payload?: Payload, prKey?: PrKey) => void;

function stateChange(previous: PullRequestDetail | undefined, next: PullRequestDetail, emit: Emit): void {
  if (next.state === 'merged' && previous?.state !== 'merged') emit('pr.merged', `merge:${next.platformId}`, next.mergedAt ?? next.closedAt ?? next.updatedAt);
  else if (next.state === 'closed' && previous?.state !== 'closed') {
    const at = next.closedAt ?? next.updatedAt;
    emit('pr.closed', `close:${next.platformId}:${at}`, at);
  } else if (next.state === 'open' && previous !== undefined && previous.state !== 'open') emit('pr.reopened', `reopen:${next.platformId}:${next.updatedAt}`, next.updatedAt);
}

function fieldChanges(previous: PullRequestDetail, next: PullRequestDetail, emit: Emit): void {
  const changed: [string, boolean][] = [['title', previous.title !== next.title], ['body', previous.body !== next.body], ['base', previous.baseRef !== next.baseRef], ['draft', previous.draft !== next.draft]];
  for (const [field, differs] of changed) if (differs) emit('pr.updated', `upd:${next.prKey}:${field}:${next.updatedAt}`, next.updatedAt, { field });
}

function revisionChanges(previous: PullRequestDetail, next: PullRequestDetail, emit: Emit): void {
  const known = new Set(previous.revisions.map((r) => r.revisionId));
  for (const revision of next.revisions) {
    if (known.has(revision.revisionId)) continue;
    // GitHub names a push by its head sha; Azure DevOps by the iteration number.
    const eventKey = revision.kind === 'iteration' ? `pr:${next.platformId}:iteration:${revision.revisionId}` : `push:${next.prKey}:${revision.sha}`;
    emit('pr.pushed', eventKey, revision.pushedAt, { revisionId: clip(revision.revisionId), forcePush: revision.forcePush });
  }
}

function threadChanges(previous: PullRequestDetail, next: PullRequestDetail, me: readonly MeAccount[], emit: Emit): void {
  const knownComments = new Set(previous.threads.flatMap((t) => t.comments.map((c) => c.platformId)));
  const wasResolved = new Map(previous.threads.map((t) => [t.platformId, t.resolved]));
  for (const thread of next.threads) {
    for (const c of thread.comments) {
      if (knownComments.has(c.platformId)) continue;
      emit('comment.added', `comment:${c.platformId}`, c.createdAt, { threadId: clip(thread.platformId), authorId: clip(c.author.platformUserId) });
      for (const account of me) {
        if (mentions(c.body, account)) emit('mention.received', `mention:${c.platformId}:${account.platformUserId}`, c.createdAt, { commentId: clip(c.platformId), accountId: clip(account.platformUserId) });
      }
    }
    if (thread.resolved && wasResolved.get(thread.platformId) === false) emit('thread.resolved', `resolved:${thread.platformId}:${next.updatedAt}`, next.updatedAt, { threadId: clip(thread.platformId) });
  }
  // The description counts as a place to be mentioned in; "comment id" is the PR's own.
  for (const account of me) {
    if (mentions(next.body, account) && !mentions(previous.body, account)) {
      emit('mention.received', `mention:body:${next.platformId}:${account.platformUserId}`, next.updatedAt, { commentId: `body:${next.platformId}`, accountId: account.platformUserId });
    }
  }
}

function reviewerChanges(previous: PullRequestDetail, next: PullRequestDetail, emit: Emit): void {
  const before = new Set(previous.reviewers.map((r) => r.reviewerRef));
  const after = new Set(next.reviewers.map((r) => r.reviewerRef));
  for (const r of next.reviewers) {
    if (before.has(r.reviewerRef)) continue;
    // Azure DevOps does not say when a reviewer was added: the PR's own update time is the platform fact nearest to it.
    const at = r.requestedAt ?? next.updatedAt;
    emit('review.requested', `reqrev:${next.prKey}:${r.reviewerRef}:${at}`, at, { reviewerRef: clip(r.reviewerRef), kind: r.kind, required: r.required });
  }
  for (const r of previous.reviewers) {
    if (!after.has(r.reviewerRef)) emit('reviewer.removed', `unreq:${next.prKey}:${r.reviewerRef}:${next.updatedAt}`, next.updatedAt, { reviewerRef: clip(r.reviewerRef) });
  }
}

/**
 * A vote is a new event when its value or its time is new. Azure DevOps gives no vote time, so the connector reports a lower bound
 * and a vote flipped back to an earlier value inside the same bound keeps the key it had: one event is lost then, never doubled.
 */
function voteChanges(previous: PullRequestDetail, next: PullRequestDetail, emit: Emit): void {
  const seen = new Set(previous.votes.map((v) => `${v.reviewerRef}:${v.value}:${v.votedAt}`));
  for (const v of next.votes) {
    if (seen.has(`${v.reviewerRef}:${v.value}:${v.votedAt}`)) continue;
    emit('vote.changed', `vote:${next.prKey}:${v.reviewerRef}:${v.value}:${v.votedAt}`, v.votedAt, { reviewerRef: clip(v.reviewerRef), value: v.value, stale: v.stale });
  }
}

function checkChanges(previous: PullRequestDetail, next: PullRequestDetail, emit: Emit): void {
  const seen = new Set(previous.checks.map((c) => `${c.revisionId}\u0000${c.name}\u0000${c.state}`));
  for (const c of next.checks) {
    if (seen.has(`${c.revisionId}\u0000${c.name}\u0000${c.state}`)) continue;
    emit('check.changed', `check:${next.prKey}:${c.revisionId}:${c.name}:${c.state}`, c.completedAt ?? c.startedAt ?? next.updatedAt, { name: clip(c.name), state: c.state, required: c.required, revisionId: clip(c.revisionId) });
  }
}

function policyChanges(previous: PullRequestDetail, next: PullRequestDetail, emit: Emit): void {
  const seen = new Set(previous.policies.map((p) => `${p.name}\u0000${p.state}`));
  for (const p of next.policies) {
    if (seen.has(`${p.name}\u0000${p.state}`)) continue;
    emit('policy.changed', `policy:${next.prKey}:${p.name}:${p.state}:${next.headSha}`, next.updatedAt, { name: clip(p.name), state: p.state, blocking: p.blocking });
  }
}
