import type {
  AccountRef, CachedPullRequest, Check, ChangedPath, InvolvementReason, InvolvementRow, InvolvementStore, Iteration, MergeRules, PolicyRequirement, PrKey,
  PrListItem, PullRequestDetail, PullRequestStore, Reviewer, Thread, Vote, WorkItemLink,
} from '@prdash/contracts';
import type Database from 'better-sqlite3';
import { promisified, type Sync } from './as-promise.js';

type Row = Record<string, unknown>;

const bit = (v: boolean): number => (v ? 1 : 0);
const account = (id: string, login: string, name: string | null, kind: string): AccountRef => ({
  platformUserId: id, login, ...(name === null ? {} : { displayName: name }), kind: kind as AccountRef['kind'],
});

/** An assignee as stored: the four fields of an account and nothing else. */
const assigneeRow = (a: AccountRef): AccountRef => ({ platformUserId: a.platformUserId, login: a.login, ...(a.displayName === undefined ? {} : { displayName: a.displayName }), kind: a.kind });

/** Marks a vote with no revision in its key: the column is part of the primary key, so it cannot be null. */
const NO_REVISION = '';
/** A changed file's line count the platform did not give. The columns are NOT NULL, and a real count is never negative, so -1 stands for unknown on the way in and out. */
const UNKNOWN_LINES = -1;

type PolicySettings = Pick<PolicyRequirement, 'approvalsRequired' | 'authorCounts' | 'codeOwnerReview' | 'requiredReviewers'>;

/** What a policy asks for beyond its kind, as JSON; null when it asks for nothing more. */
function policySettings(p: PolicyRequirement): string | null {
  const s: PolicySettings = {
    ...(p.approvalsRequired === undefined ? {} : { approvalsRequired: p.approvalsRequired }),
    ...(p.authorCounts === undefined ? {} : { authorCounts: p.authorCounts }),
    ...(p.codeOwnerReview === undefined ? {} : { codeOwnerReview: p.codeOwnerReview }),
    ...(p.requiredReviewers === undefined ? {} : { requiredReviewers: p.requiredReviewers }),
  };
  return Object.keys(s).length === 0 ? null : JSON.stringify(s);
}

/**
 * The platform cache over `pull_request` and its children, plus `pr_alias` (owner: sync). A PR is written whole: the row is
 * upserted and every child table is replaced in one transaction, so a reader never sees half of a sync. The row is found by
 * platform id first, so a rename or transfer (a new `pr_key`) keeps it: the key is rewritten, the children follow through
 * `ON UPDATE CASCADE`, and the old key is kept as an alias. Opaque JSON (labels, tags, paths) is stored as text and parsed
 * here; nothing is queried through JSON1. Reads take the exclude flag as a function (`visible`), never a column.
 */
export function createSqlitePullRequestStore(deps: { db: Database.Database; now: () => number }): PullRequestStore {
  return promisified<PullRequestStore>(createSqlitePullRequestTx(deps));
}

/** The same store, synchronous: what a unit of work hands out, so its writes join the unit's transaction. */
export function createSqlitePullRequestTx(deps: { db: Database.Database; now: () => number }): Sync<PullRequestStore> {
  const { db } = deps;
  const q = <T = Row>(sql: string) => db.prepare(sql) as Database.Statement<unknown[], T>;

  const byKey = q('SELECT * FROM pull_request WHERE pr_key = ?');
  const byPlatform = q('SELECT pr_key FROM pull_request WHERE source_id = ? AND platform_id = ?');
  const aliasOf = q<{ pr_key: string }>('SELECT pr_key FROM pr_alias WHERE old_key = ?');
  const dropAliasNamed = q('DELETE FROM pr_alias WHERE old_key = ?');
  const addAlias = q('INSERT INTO pr_alias (old_key, pr_key, moved_at) VALUES (?, ?, ?) ON CONFLICT (old_key) DO UPDATE SET pr_key = excluded.pr_key, moved_at = excluded.moved_at');
  const rewriteKey = q('UPDATE pull_request SET pr_key = ? WHERE pr_key = ?');
  const dropPr = q('DELETE FROM pull_request WHERE pr_key = ?');
  const insertPr = q(
    `INSERT INTO pull_request (pr_key, source_id, scope_key, platform_id, repo, number, author_id, author_login, author_name, author_kind, state, draft,
       title, body, base_ref, head_ref, head_sha, created_at, updated_at, closed_at, merged_at, mergeable, merge_rules, labels, fetched_at, stale_since, assignees, commit_trailers)
     VALUES (@prKey, @sourceId, @scopeKey, @platformId, @repo, @number, @authorId, @authorLogin, @authorName, @authorKind, @state, @draft,
       @title, @body, @baseRef, @headRef, @headSha, @createdAt, @updatedAt, @closedAt, @mergedAt, @mergeable, @mergeRules, @labels, @fetchedAt, NULL, @assignees, @commitTrailers)
     ON CONFLICT (pr_key) DO UPDATE SET source_id = excluded.source_id, scope_key = excluded.scope_key, platform_id = excluded.platform_id,
       repo = excluded.repo, number = excluded.number, author_id = excluded.author_id, author_login = excluded.author_login,
       author_name = excluded.author_name, author_kind = excluded.author_kind, state = excluded.state, draft = excluded.draft,
       title = excluded.title, body = excluded.body, base_ref = excluded.base_ref, head_ref = excluded.head_ref, head_sha = excluded.head_sha,
       created_at = excluded.created_at, updated_at = excluded.updated_at, closed_at = excluded.closed_at, merged_at = excluded.merged_at,
       mergeable = excluded.mergeable, merge_rules = excluded.merge_rules, labels = excluded.labels, fetched_at = excluded.fetched_at, stale_since = NULL,
       assignees = excluded.assignees, commit_trailers = excluded.commit_trailers`,
  );
  const CHILDREN = ['revision', 'changed_file', 'thread', 'reviewer_request', 'vote', 'check_run', 'policy_requirement', 'work_item_link'] as const;
  const clear = Object.fromEntries(CHILDREN.map((t) => [t, q(`DELETE FROM ${t} WHERE pr_key = ?`)])) as Record<(typeof CHILDREN)[number], Database.Statement<unknown[]>>;
  // Comments go with their thread (ON DELETE CASCADE).

  const addRevision = q('INSERT OR REPLACE INTO revision (pr_key, revision_id, ord, kind, sha, pushed_at, force_push) VALUES (?, ?, ?, ?, ?, ?, ?)');
  const addFile = q('INSERT OR REPLACE INTO changed_file (pr_key, revision_id, path, ord, status, additions, deletions, old_path) VALUES (?, ?, ?, ?, ?, ?, ?, ?)');
  const addThread = q(
    `INSERT OR REPLACE INTO thread (pr_key, platform_id, ord, kind, path, line, side, revision_id, resolved, resolver_id, resolver_login, resolver_name, resolver_kind, outdated)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
  );
  const addComment = q(
    `INSERT OR REPLACE INTO comment (pr_key, thread_id, platform_id, ord, author_id, author_login, author_name, author_kind, body, created_at, edited_at, in_reply_to)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
  );
  const addReviewer = q('INSERT OR REPLACE INTO reviewer_request (pr_key, reviewer_ref, ord, kind, login, required, requested_at) VALUES (?, ?, ?, ?, ?, ?, ?)');
  const addVote = q('INSERT OR REPLACE INTO vote (pr_key, reviewer_ref, revision_id, ord, value, platform_value, voted_at, stale) VALUES (?, ?, ?, ?, ?, ?, ?, ?)');
  const addCheck = q('INSERT OR REPLACE INTO check_run (pr_key, revision_id, name, ord, state, required, url, started_at, completed_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)');
  const addPolicy = q('INSERT OR REPLACE INTO policy_requirement (pr_key, name, ord, kind, state, blocking, required_paths, settings) VALUES (?, ?, ?, ?, ?, ?, ?, ?)');
  const addWorkItem = q('INSERT OR REPLACE INTO work_item_link (pr_key, ref, ord, title, state, type, priority, tags, url) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)');

  const checkForeignKeys = (): void => {
    if ((db.pragma('foreign_keys', { simple: true }) as number) !== 1) throw new Error('the PR cache needs foreign keys ON: children follow a rekey through ON UPDATE CASCADE');
  };

  const rekeyRow = (oldKey: string, newKey: string): void => {
    if (oldKey === newKey) return;
    // A key held by a different PR is that PR's: the new key now names the moved row, so the other row (and its aliases) goes.
    dropPr.run(newKey);
    dropAliasNamed.run(newKey);
    rewriteKey.run(newKey, oldKey);
    addAlias.run(oldKey, newKey, deps.now());
  };

  const resolveKey = (key: string): string | undefined => {
    if (byKey.get(key) !== undefined) return key;
    return aliasOf.get(key)?.pr_key;
  };

  const upsert = db.transaction((pr: { detail: PullRequestDetail; sourceId: string; scopeKey: string; fetchedAt: number }) => {
    checkForeignKeys();
    const d = pr.detail;
    const held = (byPlatform.get(pr.sourceId, d.platformId) as { pr_key: string } | undefined)?.pr_key;
    let created = held === undefined;
    if (held !== undefined && held !== d.prKey) rekeyRow(held, d.prKey);
    if (held === undefined) {
      const sameKey = byKey.get(d.prKey) as { platform_id: string } | undefined;
      if (sameKey !== undefined) {
        // The key is held by another PR (a transfer away followed by a new PR with that number): the old row is not this one.
        dropPr.run(d.prKey);
        created = true;
      }
      dropAliasNamed.run(d.prKey);
    }
    insertPr.run({
      prKey: d.prKey, sourceId: pr.sourceId, scopeKey: pr.scopeKey, platformId: d.platformId, repo: d.repo, number: d.number,
      authorId: d.author.platformUserId, authorLogin: d.author.login, authorName: d.author.displayName ?? null, authorKind: d.author.kind,
      state: d.state, draft: bit(d.draft), title: d.title, body: d.body, baseRef: d.baseRef, headRef: d.headRef, headSha: d.headSha,
      createdAt: d.createdAt, updatedAt: d.updatedAt, closedAt: d.closedAt ?? null, mergedAt: d.mergedAt ?? null, mergeable: d.mergeable ?? null, mergeRules: d.mergeRules === undefined ? null : JSON.stringify(d.mergeRules),
      labels: JSON.stringify(d.labels), fetchedAt: pr.fetchedAt,
      // Absent is NULL (not known); an empty list is stored as one (none).
      assignees: d.assignees === undefined ? null : JSON.stringify(d.assignees.map(assigneeRow)), commitTrailers: d.commitTrailers === undefined ? null : JSON.stringify(d.commitTrailers),
    });
    for (const t of CHILDREN) clear[t].run(d.prKey);
    d.revisions.forEach((r, i) => addRevision.run(d.prKey, r.revisionId, i, r.kind, r.sha, r.pushedAt, bit(r.forcePush)));
    d.files.forEach((f, i) => addFile.run(d.prKey, f.revisionId, f.path, i, f.status, f.additions ?? UNKNOWN_LINES, f.deletions ?? UNKNOWN_LINES, f.oldPath ?? null));
    d.threads.forEach((t, i) => {
      const by = t.resolvedBy;
      addThread.run(
        d.prKey, t.platformId, i, t.kind, t.path ?? null, t.line ?? null, t.side ?? null, t.revisionId ?? null, bit(t.resolved),
        by?.platformUserId ?? null, by?.login ?? null, by?.displayName ?? null, by?.kind ?? null, bit(t.outdated),
      );
      t.comments.forEach((c, j) =>
        addComment.run(d.prKey, t.platformId, c.platformId, j, c.author.platformUserId, c.author.login, c.author.displayName ?? null, c.author.kind, c.body, c.createdAt, c.editedAt ?? null, c.inReplyTo ?? null),
      );
    });
    d.reviewers.forEach((r, i) => addReviewer.run(d.prKey, r.reviewerRef, i, r.kind, r.login, bit(r.required), r.requestedAt ?? null));
    d.votes.forEach((v, i) => addVote.run(d.prKey, v.reviewerRef, v.revisionId ?? NO_REVISION, i, v.value, v.platformValue, v.votedAt, bit(v.stale)));
    d.checks.forEach((c, i) => addCheck.run(d.prKey, c.revisionId, c.name, i, c.state, bit(c.required), c.url ?? null, c.startedAt ?? null, c.completedAt ?? null));
    d.policies.forEach((p, i) => addPolicy.run(d.prKey, p.name, i, p.kind, p.state, bit(p.blocking), p.requiredPaths === undefined ? null : JSON.stringify(p.requiredPaths), policySettings(p)));
    d.workItems.forEach((w, i) => addWorkItem.run(d.prKey, w.ref, i, w.title, w.state, w.type ?? null, w.priority ?? null, JSON.stringify(w.tags), w.url ?? null));
    return { created };
  });

  const read = (key: string): CachedPullRequest | undefined => {
    const k = resolveKey(key);
    if (k === undefined) return undefined;
    const r = byKey.get(k) as Row;
    const rows = (table: string): Row[] => db.prepare(`SELECT * FROM ${table} WHERE pr_key = ? ORDER BY ord`).all(k) as Row[];
    const str = (v: unknown): string => v as string;
    const num = (v: unknown): number => v as number;
    const maybe = <T>(v: unknown): T | null => (v === null || v === undefined ? null : (v as T));

    const comments = new Map<string, Row[]>();
    for (const c of rows('comment')) comments.set(str(c.thread_id), [...(comments.get(str(c.thread_id)) ?? []), c]);

    const threads = rows('thread').map((t): Thread => ({
      platformId: str(t.platform_id), kind: t.kind as Thread['kind'],
      ...(t.path === null ? {} : { path: str(t.path) }), ...(t.line === null ? {} : { line: num(t.line) }),
      ...(t.side === null ? {} : { side: t.side as NonNullable<Thread['side']> }), ...(t.revision_id === null ? {} : { revisionId: str(t.revision_id) }),
      resolved: t.resolved === 1,
      ...(t.resolver_id === null ? {} : { resolvedBy: account(str(t.resolver_id), str(t.resolver_login), maybe<string>(t.resolver_name), str(t.resolver_kind)) }),
      outdated: t.outdated === 1,
      comments: (comments.get(str(t.platform_id)) ?? []).map((c) => ({
        platformId: str(c.platform_id), author: account(str(c.author_id), str(c.author_login), maybe<string>(c.author_name), str(c.author_kind)),
        body: str(c.body), createdAt: num(c.created_at), ...(c.edited_at === null ? {} : { editedAt: num(c.edited_at) }),
        ...(c.in_reply_to === null ? {} : { inReplyTo: str(c.in_reply_to) }),
      })),
    }));

    const detail: PullRequestDetail = {
      prKey: k as PrKey, platformId: str(r.platform_id), repo: str(r.repo), number: num(r.number), state: r.state as PullRequestDetail['state'],
      draft: r.draft === 1, title: str(r.title), body: str(r.body), author: account(str(r.author_id), str(r.author_login), maybe<string>(r.author_name), str(r.author_kind)),
      baseRef: str(r.base_ref), headRef: str(r.head_ref), headSha: str(r.head_sha), createdAt: num(r.created_at), updatedAt: num(r.updated_at),
      ...(r.closed_at === null ? {} : { closedAt: num(r.closed_at) }), ...(r.merged_at === null ? {} : { mergedAt: num(r.merged_at) }),
      ...(r.mergeable === null ? {} : { mergeable: r.mergeable as NonNullable<PullRequestDetail['mergeable']> }),
      labels: JSON.parse(str(r.labels)) as string[],
      ...(r.merge_rules === null || r.merge_rules === undefined ? {} : { mergeRules: JSON.parse(str(r.merge_rules)) as MergeRules }),
      ...(r.assignees === null || r.assignees === undefined ? {} : { assignees: (JSON.parse(str(r.assignees)) as AccountRef[]).map((a) => account(a.platformUserId, a.login, a.displayName ?? null, a.kind)) }),
      ...(r.commit_trailers === null || r.commit_trailers === undefined ? {} : { commitTrailers: JSON.parse(str(r.commit_trailers)) as string[] }),
      reviewers: rows('reviewer_request').map((x): Reviewer => ({
        reviewerRef: str(x.reviewer_ref), kind: x.kind as Reviewer['kind'], login: str(x.login), required: x.required === 1,
        ...(x.requested_at === null ? {} : { requestedAt: num(x.requested_at) }),
      })),
      threads,
      votes: rows('vote').map((x): Vote => ({
        reviewerRef: str(x.reviewer_ref), value: x.value as Vote['value'], platformValue: str(x.platform_value), votedAt: num(x.voted_at),
        ...(x.revision_id === NO_REVISION ? {} : { revisionId: str(x.revision_id) }), stale: x.stale === 1,
      })),
      checks: rows('check_run').map((x): Check => ({
        name: str(x.name), state: x.state as Check['state'], required: x.required === 1, revisionId: str(x.revision_id),
        ...(x.url === null ? {} : { url: str(x.url) }), ...(x.started_at === null ? {} : { startedAt: num(x.started_at) }),
        ...(x.completed_at === null ? {} : { completedAt: num(x.completed_at) }),
      })),
      policies: rows('policy_requirement').map((x): PolicyRequirement => ({
        name: str(x.name), kind: x.kind as PolicyRequirement['kind'], state: x.state as PolicyRequirement['state'], blocking: x.blocking === 1,
        ...(x.required_paths === null ? {} : { requiredPaths: JSON.parse(str(x.required_paths)) as string[] }),
        ...(x.settings === null || x.settings === undefined ? {} : (JSON.parse(str(x.settings)) as PolicySettings)),
      })),
      revisions: rows('revision').map((x): Iteration => ({
        revisionId: str(x.revision_id), kind: x.kind as Iteration['kind'], sha: str(x.sha), pushedAt: num(x.pushed_at), forcePush: x.force_push === 1,
      })),
      files: rows('changed_file').map((x): ChangedPath => ({
        path: str(x.path), ...(x.old_path === null ? {} : { oldPath: str(x.old_path) }), status: x.status as ChangedPath['status'],
        ...(num(x.additions) === UNKNOWN_LINES ? {} : { additions: num(x.additions) }), ...(num(x.deletions) === UNKNOWN_LINES ? {} : { deletions: num(x.deletions) }), revisionId: str(x.revision_id),
      })),
      workItems: rows('work_item_link').map((x): WorkItemLink => ({
        ref: str(x.ref), title: str(x.title), state: str(x.state), ...(x.type === null ? {} : { type: str(x.type) }),
        ...(x.priority === null ? {} : { priority: num(x.priority) }), tags: JSON.parse(str(x.tags)) as string[], ...(x.url === null ? {} : { url: str(x.url) }),
      })),
    };
    return { detail, sourceId: str(r.source_id), scopeKey: str(r.scope_key), fetchedAt: num(r.fetched_at), staleSince: maybe<number>(r.stale_since) };
  };

  const toItem = (r: Row): PrListItem => ({
    prKey: r.pr_key as PrKey, sourceId: r.source_id as string, scopeKey: r.scope_key as string, repo: r.repo as string, number: r.number as number,
    title: r.title as string, state: r.state as PrListItem['state'], draft: r.draft === 1, authorLogin: r.author_login as string,
    headSha: r.head_sha as string, updatedAt: r.updated_at as number, fetchedAt: r.fetched_at as number, staleSince: (r.stale_since as number | null) ?? null,
  });
  const listAll = q('SELECT * FROM pull_request ORDER BY updated_at DESC, pr_key');
  const listBySource = q('SELECT * FROM pull_request WHERE source_id = ? ORDER BY updated_at DESC, pr_key');
  const stale = q("UPDATE pull_request SET stale_since = ? WHERE source_id = ? AND state = 'open' AND fetched_at < ? AND stale_since IS NULL");
  const closedBefore = q("DELETE FROM pull_request WHERE state <> 'open' AND updated_at < ?");

  return {
    upsert: (pr) => upsert(pr),
    get: (key) => read(key),
    resolve: (key) => resolveKey(key) as PrKey | undefined,
    list: (query = {}) => {
      const rows = (query.sourceId === undefined ? listAll.all() : listBySource.all(query.sourceId)) as Row[];
      return rows.filter((r) => (query.state === undefined || r.state === query.state) && (query.visible === undefined || query.visible(r.scope_key as string))).map(toItem);
    },
    rekey: (oldKey, newKey) => {
      db.transaction(() => {
        checkForeignKeys();
        const current = resolveKey(oldKey);
        if (current === undefined) throw new Error(`no cached pull request for ${oldKey}`);
        rekeyRow(current, newKey);
        if (oldKey !== current && oldKey !== newKey) addAlias.run(oldKey, newKey, deps.now());
      })();
    },
    markStale: (sourceId, before, since) => stale.run(since, sourceId, before).changes,
    remove: (key) => {
      const k = resolveKey(key);
      if (k !== undefined) dropPr.run(k);
    },
    pruneClosed: (before) => closedBefore.run(before).changes,
  };
}

/** `pr_involvement` (owner: sync): one row per (PR, account, reason), `first_seen_at` kept and `last_seen_at` moved on each sighting. */
export function createSqliteInvolvementStore(deps: { db: Database.Database }): InvolvementStore {
  return promisified<InvolvementStore>(createSqliteInvolvementTx(deps));
}

/** The same store, synchronous: what a unit of work hands out, so its writes join the unit's transaction. */
export function createSqliteInvolvementTx(deps: { db: Database.Database }): Sync<InvolvementStore> {
  const { db } = deps;
  const touch = db.prepare(
    `INSERT INTO pr_involvement (pr_key, account_id, reason, first_seen_at, last_seen_at) VALUES (?, ?, ?, ?, ?)
     ON CONFLICT (pr_key, account_id, reason) DO UPDATE SET last_seen_at = excluded.last_seen_at`,
  );
  const forPr = db.prepare('SELECT * FROM pr_involvement WHERE pr_key = ? ORDER BY account_id, reason');
  const forAccount = db.prepare('SELECT * FROM pr_involvement WHERE account_id = ? ORDER BY pr_key, reason');
  const drop = db.prepare(
    `DELETE FROM pr_involvement WHERE account_id = ? AND last_seen_at < ?
       AND pr_key IN (SELECT pr_key FROM pull_request WHERE source_id = ?)`,
  );
  const resolve = db.prepare('SELECT pr_key FROM pull_request WHERE pr_key = ? UNION SELECT pr_key FROM pr_alias WHERE old_key = ?');
  const touchAll = db.transaction((prKey: string, accountId: string, reasons: readonly InvolvementReason[], at: number) => {
    const row = resolve.get(prKey, prKey) as { pr_key: string } | undefined;
    if (row === undefined) throw new Error(`no cached pull request for ${prKey}: cache it before recording why it matters`);
    for (const reason of reasons) touch.run(row.pr_key, accountId, reason, at, at);
  });
  const toRow = (r: Row): InvolvementRow => ({
    prKey: r.pr_key as PrKey, accountId: r.account_id as string, reason: r.reason as InvolvementReason,
    firstSeenAt: r.first_seen_at as number, lastSeenAt: r.last_seen_at as number,
  });
  return {
    touch: (prKey, accountId, reasons, at) => touchAll(prKey, accountId, reasons, at),
    forPr: (prKey) => (forPr.all(prKey) as Row[]).map(toRow),
    forAccount: (accountId) => {
      const out = new Map<string, { prKey: PrKey; reasons: InvolvementReason[]; firstSeenAt: number; lastSeenAt: number }>();
      for (const r of (forAccount.all(accountId) as Row[]).map(toRow)) {
        const e = out.get(r.prKey);
        if (e === undefined) out.set(r.prKey, { prKey: r.prKey, reasons: [r.reason], firstSeenAt: r.firstSeenAt, lastSeenAt: r.lastSeenAt });
        else {
          e.reasons.push(r.reason);
          e.firstSeenAt = Math.min(e.firstSeenAt, r.firstSeenAt);
          e.lastSeenAt = Math.max(e.lastSeenAt, r.lastSeenAt);
        }
      }
      return [...out.values()];
    },
    dropUnseen: (sourceId, accountId, before) => drop.run(accountId, before, sourceId).changes,
  };
}
