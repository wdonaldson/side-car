import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { PrKey, PullRequestDetail, ScopeNodeRow, SourceIdentityRow, SourceRow, SyncCycleRow } from '@prdash/contracts';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { openMemoryStorage, type Db } from '../adapters/memory-storage.js';
import { openStorage } from '../adapters/migration-runner.js';
import { createSqliteInvolvementStore, createSqlitePullRequestStore } from '../adapters/sqlite-pull-request-store.js';
import { createSqliteSourceIdentityStore, createSqliteSourceStore } from '../adapters/sqlite-source-store.js';
import { createSqliteSyncStateStore } from '../adapters/sqlite-sync-state-store.js';
import { MIGRATIONS, SYNC_V6 } from '../migrations/index.js';

// F01 T006: the sync tables (migration 6) and their repositories round-trip every entity, keep a PR through a rename or
// transfer, take the exclude flag through a port, and hold no secret.

const T0 = Date.UTC(2026, 5, 1, 12);
const SRC = 'gh:github.com';
const ORG = 'gh:github.com/acme';
const REPO = 'gh:github.com/acme/api';
const key = (n: number, repo = REPO): PrKey => `${repo}#${n}` as PrKey;
const ME = { platformUserId: 'U_me', login: 'me', displayName: 'Me Myself', kind: 'person' as const };

const source: SourceRow = {
  id: SRC, ownerId: 'owner-1', platform: 'github', baseUrl: 'https://github.com', edition: 'github.com', displayName: 'GitHub',
  addedAt: T0, lastDiscoveredAt: null, access: 'ok',
};
const org: ScopeNodeRow = { naturalKey: ORG, sourceId: SRC, level: 'org', parent: null, platformId: 'O_acme', name: 'acme', defaultBranch: null, archived: false, seenAt: T0, access: 'ok' };
const repo: ScopeNodeRow = { naturalKey: REPO, sourceId: SRC, level: 'repo', parent: ORG, platformId: 'R_api', name: 'api', defaultBranch: 'main', archived: false, seenAt: T0, access: 'ok' };

/** A PR with every optional field and every child present, so a round trip proves each column. */
function detail(n: number, over: Partial<PullRequestDetail> = {}): PullRequestDetail {
  return {
    prKey: key(n), platformId: `PR_${n}`, repo: 'acme/api', number: n, state: 'open', draft: true, title: `Change ${n}`, body: 'Body with `code` and "quotes".',
    author: ME, baseRef: 'main', headRef: `feature/${n}`, headSha: 'a'.repeat(40), createdAt: T0 - 5000, updatedAt: T0 - 1000, closedAt: T0 - 500, mergedAt: T0 - 400,
    mergeable: 'conflicting', labels: ['bug', 'p1'],
    mergeRules: { state: 'partial', cause: 'no-access', staleApprovalsDismissed: true, upToDateRequired: false, threadResolutionRequired: true },
    reviewers: [
      { reviewerRef: 'U_bob', kind: 'account', login: 'bob', required: true, requestedAt: T0 - 900 },
      { reviewerRef: 'T_core', kind: 'team', login: 'acme/core', required: false },
    ],
    threads: [
      {
        platformId: 'TH_1', kind: 'review', path: 'src/a.ts', line: 12, side: 'head', revisionId: 'r2', resolved: true,
        resolvedBy: { platformUserId: 'U_bob', login: 'bob', kind: 'person' }, outdated: true,
        comments: [
          { platformId: 'C_1', author: ME, body: 'first', createdAt: T0 - 800, editedAt: T0 - 700 },
          { platformId: 'C_2', author: { platformUserId: 'U_bot', login: 'ci-bot', kind: 'bot' }, body: 'second', createdAt: T0 - 600, inReplyTo: 'C_1' },
        ],
      },
      { platformId: 'TH_2', kind: 'issue', resolved: false, outdated: false, comments: [] },
    ],
    votes: [
      { reviewerRef: 'U_bob', value: 'approved', platformValue: 'APPROVED', votedAt: T0 - 300, revisionId: 'r1', stale: true },
      { reviewerRef: 'U_cat', value: 'commented', platformValue: 'COMMENTED', votedAt: T0 - 200, stale: false },
    ],
    checks: [
      { name: 'build', state: 'success', required: true, revisionId: 'r2', url: 'https://ci.example.test/1', startedAt: T0 - 400, completedAt: T0 - 350 },
      { name: 'lint', state: 'pending', required: false, revisionId: 'r2' },
    ],
    policies: [
      { name: 'reviewers', kind: 'required-reviewers', state: 'pending', blocking: true, requiredPaths: ['/src/*', '/docs/*'], requiredReviewers: [{ reviewerRef: 'U_bob', login: 'bob' }] },
      { name: '2 approving reviews', kind: 'min-reviewers', state: 'pending', blocking: true, approvalsRequired: 2, authorCounts: false, codeOwnerReview: true },
      { name: 'comments', kind: 'comments-resolved', state: 'satisfied', blocking: false },
    ],
    revisions: [
      { revisionId: 'r1', kind: 'head-sha', sha: 'b'.repeat(40), pushedAt: T0 - 3000, forcePush: false },
      { revisionId: 'r2', kind: 'head-sha', sha: 'a'.repeat(40), pushedAt: T0 - 2000, forcePush: true },
    ],
    files: [
      { path: 'src/a.ts', status: 'modified', additions: 3, deletions: 1, revisionId: 'r2' },
      { path: 'src/b.ts', oldPath: 'src/old.ts', status: 'renamed', additions: 0, deletions: 0, revisionId: 'r2' },
    ],
    workItems: [
      { ref: '#9', title: 'Fix it', state: 'open', type: 'issue', priority: 2, tags: ['x', 'y'], url: 'https://github.test/acme/api/issues/9' },
      { ref: '#10', title: 'Other', state: 'closed', tags: [] },
    ],
    ...over,
  };
}

let db: Db;
beforeEach(async () => {
  db = openMemoryStorage();
  await createSqliteSourceStore({ db }).put(source);
  await createSqliteSourceStore({ db }).putNodes([org, repo]);
});
const prs = (now = () => T0) => createSqlitePullRequestStore({ db, now });
const put = (d: PullRequestDetail, fetchedAt = T0, scopeKey = REPO) => prs().upsert({ detail: d, sourceId: SRC, scopeKey, fetchedAt });

describe('migration 6 (sync)', () => {
  it('is owned by sync, comes after the event log, and creates every table of the data model', () => {
    expect(MIGRATIONS.find((m) => m.version === 6)).toMatchObject({ version: 6, section: 'sync' });
    const names = (db.prepare("SELECT name FROM sqlite_master WHERE type = 'table'").all() as { name: string }[]).map((r) => r.name);
    expect(names).toEqual(expect.arrayContaining([
      'source', 'scope_node', 'pull_request', 'pr_alias', 'revision', 'changed_file', 'thread', 'comment', 'reviewer_request', 'vote',
      'check_run', 'policy_requirement', 'work_item_link', 'pr_involvement', 'sync_cursor', 'rate_budget', 'sync_cycle', 'source_identity', 'source_group',
    ]));
  });

  it('adds the tables to a database at the previous version and keeps what it held', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'prdash-sync-'));
    try {
      const old = await openStorage({ dataDir: dir, migrations: MIGRATIONS.slice(0, 5), appVersion: '0.9.0', now: () => T0 });
      old.db.prepare("INSERT INTO meta (key, value) VALUES ('kept', 'yes')").run();
      old.db.close();
      const opened = await openStorage({ dataDir: dir, migrations: MIGRATIONS, appVersion: '1.0.0', now: () => T0 });
      try {
        expect((opened.db.prepare("SELECT value FROM meta WHERE key = 'kept'").get() as { value: string }).value).toBe('yes');
        expect(opened.db.prepare("SELECT name FROM sqlite_master WHERE name = 'pull_request'").get()).toBeDefined();
      } finally {
        opened.db.close();
      }
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it('holds no column that could carry a credential', () => {
    const tables = [...SYNC_V6.matchAll(/CREATE TABLE (\w+)/g)].map((m) => m[1] as string);
    expect(tables).toHaveLength(19);
    const cols = tables.flatMap((t) => (db.prepare(`SELECT '${t}' AS t, name AS c FROM pragma_table_info('${t}')`).all() as { t: string; c: string }[]));
    // The one match is the platform's page cursor, an opaque paging marker the connector reads back; it is not a credential.
    expect(cols.filter((r) => /token|secret|password|credential|api_key/i.test(r.c)).map((r) => `${r.t}.${r.c}`)).toEqual(['sync_cursor.cursor_token']);
  });
});

describe('sources and scope nodes', () => {
  it('round-trip a source and list the owner own, oldest first', async () => {
    const s = createSqliteSourceStore({ db });
    await s.put({ ...source, id: 'ado:dev.azure.com/contoso', platform: 'ado', edition: 'ado-services', addedAt: T0 + 1, lastDiscoveredAt: T0 + 5, access: 'sso-required' });
    await s.put({ ...source, id: 'gh:other', ownerId: 'someone-else' });
    expect(await s.get(SRC)).toEqual(source);
    expect((await s.list('owner-1')).map((x) => x.id)).toEqual([SRC, 'ado:dev.azure.com/contoso']);
    expect((await s.get('ado:dev.azure.com/contoso'))?.access).toBe('sso-required');
    await s.put({ ...source, displayName: 'Renamed' });
    expect((await s.get(SRC))?.displayName).toBe('Renamed');
  });

  it('round-trip nodes, and a transfer or rename keeps the node, its children and its PRs', async () => {
    const s = createSqliteSourceStore({ db });
    expect(await s.nodes(SRC)).toEqual([org, repo]);
    await put(detail(1));
    await s.putNodes([{ ...org, naturalKey: 'gh:github.com/acme-inc', name: 'acme-inc', seenAt: T0 + 10 }]);
    const nodes = await s.nodes(SRC);
    expect(nodes.map((n) => [n.naturalKey, n.platformId, n.parent])).toEqual([['gh:github.com/acme-inc', 'O_acme', null], [REPO, 'R_api', 'gh:github.com/acme-inc']]);
    await s.putNodes([{ ...repo, naturalKey: 'gh:github.com/acme-inc/api', parent: 'gh:github.com/acme-inc', seenAt: T0 + 10 }]);
    expect((await prs().get(key(1)))?.scopeKey).toBe('gh:github.com/acme-inc/api');
    expect(await s.node(REPO)).toBeUndefined();
  });

  it('refuse to move a node onto a key another node already holds', async () => {
    await expect(createSqliteSourceStore({ db }).putNodes([{ ...org, platformId: 'R_api' }])).rejects.toThrow(/already held/);
  });

  it('forgets nodes not seen since a time, and remove cascades to everything under the source', async () => {
    const s = createSqliteSourceStore({ db });
    await s.putNodes([{ ...repo, naturalKey: 'gh:github.com/acme/old', platformId: 'R_old', seenAt: T0 - 100 }]);
    expect(await s.forgetNodes(SRC, T0)).toBe(1);
    await put(detail(1));
    const st = createSqliteSyncStateStore({ db });
    await st.putCursor({ sourceId: SRC, scopeKey: '', kind: 'changes', cursorAt: 1, cursorToken: null, lastFullAt: null, overlapMs: 0 });
    await createSqliteSourceIdentityStore({ db }).put(identity());
    await s.remove(SRC);
    for (const t of ['scope_node', 'pull_request', 'revision', 'thread', 'comment', 'vote', 'check_run', 'sync_cursor', 'source_identity']) {
      expect((db.prepare(`SELECT COUNT(*) AS n FROM ${t}`).get() as { n: number }).n, t).toBe(0);
    }
  });
});

describe('the pull request cache', () => {
  it('round-trips a PR with every optional field and every child, in order', async () => {
    expect(await put(detail(1))).toEqual({ created: true });
    const got = await prs().get(key(1));
    expect(got).toEqual({ detail: detail(1), sourceId: SRC, scopeKey: REPO, fetchedAt: T0, staleSince: null });
  });

  it('keeps what the connector read of the branch rules, and a PR written without it comes back without it (not read yet, never none)', async () => {
    await put(detail(20));
    expect((await prs().get(key(20)))?.detail.mergeRules).toEqual({ state: 'partial', cause: 'no-access', staleApprovalsDismissed: true, upToDateRequired: false, threadResolutionRequired: true });
    expect((await prs().get(key(20)))?.detail.policies.find((p) => p.kind === 'min-reviewers')).toEqual({ name: '2 approving reviews', kind: 'min-reviewers', state: 'pending', blocking: true, approvalsRequired: 2, authorCounts: false, codeOwnerReview: true });
    const { mergeRules: _gone, ...older } = detail(21);
    void _gone;
    await put(older as PullRequestDetail);
    expect((await prs().get(key(21)))?.detail).not.toHaveProperty('mergeRules');
    // A later write replaces the rules, and a policy with nothing more to say stays bare.
    await put({ ...detail(20), mergeRules: { state: 'read' } });
    expect((await prs().get(key(20)))?.detail.mergeRules).toEqual({ state: 'read' });
    expect((await prs().get(key(20)))?.detail.policies.find((p) => p.kind === 'comments-resolved')).toEqual({ name: 'comments', kind: 'comments-resolved', state: 'satisfied', blocking: false });
  });

  it('round-trips a PR with only the required fields', async () => {
    const bare: PullRequestDetail = {
      prKey: key(2), platformId: 'PR_2', repo: 'acme/api', number: 2, state: 'merged', draft: false, title: 't', body: '', author: { platformUserId: 'U_x', login: 'x', kind: 'service' },
      baseRef: 'main', headRef: 'h', headSha: 'c'.repeat(40), createdAt: 1, updatedAt: 2, labels: [], reviewers: [], threads: [], votes: [], checks: [], policies: [], revisions: [], files: [], workItems: [],
    };
    await put(bare);
    expect((await prs().get(key(2)))?.detail).toEqual(bare);
  });

  it('keeps a changed file whose platform gave no line counts unknown: absent in, absent out, and never 0', async () => {
    const bare: PullRequestDetail = {
      prKey: key(3), platformId: 'PR_3', repo: 'acme/api', number: 3, state: 'open', draft: false, title: 't', body: '', author: { platformUserId: 'U_x', login: 'x', kind: 'person' },
      baseRef: 'main', headRef: 'h', headSha: 'c'.repeat(40), createdAt: 1, updatedAt: 2, labels: [], reviewers: [], threads: [], votes: [], checks: [], policies: [], revisions: [],
      files: [
        { path: 'a.cs', status: 'modified', revisionId: '2' },
        { path: 'b.cs', status: 'added', additions: 0, deletions: 0, revisionId: '2' },
        { path: 'c.cs', status: 'modified', additions: 4, revisionId: '2' },
      ],
      workItems: [],
    };
    await put(bare);
    const files = (await prs().get(key(3)))?.detail.files ?? [];
    expect(files).toEqual(bare.files);
    expect('additions' in (files[0] ?? {})).toBe(false);
    expect(files[1]).toMatchObject({ additions: 0, deletions: 0 });
  });

  it('replaces the children on a second write and says it was not created', async () => {
    await put(detail(1));
    const smaller = detail(1, { threads: [], votes: [], checks: [], title: 'Retitled' });
    expect(await put(smaller, T0 + 50)).toEqual({ created: false });
    const got = await prs().get(key(1));
    expect(got?.detail).toEqual(smaller);
    expect(got?.fetchedAt).toBe(T0 + 50);
    expect((db.prepare('SELECT COUNT(*) AS n FROM comment').get() as { n: number }).n).toBe(0);
  });

  it('keeps the row, its children and its involvement through a rename, and resolves the old key', async () => {
    await put(detail(1));
    const inv = createSqliteInvolvementStore({ db });
    await inv.touch(key(1), 'U_me', ['author'], T0);
    const moved = key(1, 'gh:github.com/acme/api-v2');
    await put(detail(1, { prKey: moved, repo: 'acme/api-v2' }), T0 + 10, 'gh:github.com/acme/api-v2');
    expect(await prs().get(key(1))).toMatchObject({ detail: { prKey: moved, platformId: 'PR_1', threads: [{ platformId: 'TH_1' }, { platformId: 'TH_2' }] } });
    expect(await prs().resolve(key(1))).toBe(moved);
    expect((db.prepare('SELECT COUNT(*) AS n FROM pull_request').get() as { n: number }).n).toBe(1);
    expect(await inv.forPr(moved)).toHaveLength(1);
    expect(await inv.forPr(key(1))).toHaveLength(0);
  });

  it('rekeys by key, chains aliases, and refuses an unknown PR', async () => {
    await put(detail(1));
    const b = key(1, 'gh:github.com/acme/b');
    const c = key(1, 'gh:github.com/acme/c');
    await prs().rekey(key(1), b);
    await prs().rekey(b, c);
    expect(await prs().resolve(key(1))).toBe(c);
    expect(await prs().resolve(b)).toBe(c);
    expect((await prs().get(c))?.detail.threads).toHaveLength(2);
    await expect(prs().rekey(key(99), c)).rejects.toThrow(/no cached pull request/);
  });

  it('treats a key held by a different platform id as a different PR', async () => {
    await put(detail(1));
    expect(await put(detail(1, { platformId: 'PR_other', title: 'New one' }))).toEqual({ created: true });
    expect((await prs().get(key(1)))?.detail).toMatchObject({ platformId: 'PR_other', title: 'New one' });
    expect((db.prepare('SELECT COUNT(*) AS n FROM pull_request').get() as { n: number }).n).toBe(1);
  });

  it('lists by source and state, newest first, and applies the exclude flag through the port, not a column', async () => {
    await createSqliteSourceStore({ db }).putNodes([{ ...repo, naturalKey: 'gh:github.com/acme/web', platformId: 'R_web', name: 'web' }]);
    await put(detail(1, { updatedAt: 100 }));
    await put(detail(2, { updatedAt: 300, state: 'merged' }));
    await put(detail(3, { prKey: key(3, 'gh:github.com/acme/web'), updatedAt: 200 }), T0, 'gh:github.com/acme/web');
    expect((await prs().list()).map((p) => p.number)).toEqual([2, 3, 1]);
    expect((await prs().list({ state: 'open' })).map((p) => p.number)).toEqual([3, 1]);
    const excluded = new Set(['gh:github.com/acme/web']);
    expect((await prs().list({ visible: (k) => !excluded.has(k) })).map((p) => p.number)).toEqual([2, 1]);
    expect(await prs().list({ sourceId: 'nope' })).toEqual([]);
    const columns = (db.prepare("SELECT p.name AS c FROM pragma_table_info('pull_request') p UNION SELECT p.name FROM pragma_table_info('scope_node') p").all() as { c: string }[]).map((r) => r.c);
    expect(columns.filter((c) => /exclu/i.test(c))).toEqual([]);
  });

  it('marks stale only open PRs fetched before the cycle, once, and a fresh write clears it', async () => {
    await put(detail(1), T0 - 100);
    await put(detail(2, { state: 'closed' }), T0 - 100);
    await put(detail(3), T0 + 100);
    expect(await prs().markStale(SRC, T0, T0 + 200)).toBe(1);
    expect(await prs().markStale(SRC, T0, T0 + 300)).toBe(0);
    expect((await prs().get(key(1)))?.staleSince).toBe(T0 + 200);
    await put(detail(1), T0 + 400);
    expect((await prs().get(key(1)))?.staleSince).toBeNull();
  });

  it('prunes closed and merged PRs last updated before a time, with their children, and never an open one', async () => {
    await put(detail(1, { state: 'merged', updatedAt: 10 }));
    await put(detail(2, { state: 'closed', updatedAt: 500 }));
    await put(detail(3, { state: 'open', updatedAt: 10 }));
    expect(await prs().pruneClosed(100)).toBe(1);
    expect((await prs().list()).map((p) => p.number).sort()).toEqual([2, 3]);
    expect((db.prepare("SELECT COUNT(*) AS n FROM thread WHERE pr_key = ?").get(key(1)) as { n: number }).n).toBe(0);
    await prs().remove(key(2));
    expect(await prs().get(key(2))).toBeUndefined();
  });

  it('refuses to write when foreign keys are off, because a rekey would orphan the children', async () => {
    db.pragma('foreign_keys = OFF');
    await expect(put(detail(1))).rejects.toThrow(/foreign keys/);
  });
});

// F04 T003 (#49): who the platform lists as assigned, and the trailer lines of the commits. NULL is "not known"; an empty list is "none".
describe('assignees and commit trailers (migration 15)', () => {
  const BOT = { platformUserId: 'U_bot', login: 'acme-agent[bot]', kind: 'bot' as const };

  it('is owned by sync and adds two nullable columns', () => {
    expect(MIGRATIONS.find((m) => m.version === 15)).toMatchObject({ version: 15, section: 'sync' });
    const cols = db.prepare("SELECT name, \"notnull\" AS nn FROM pragma_table_info('pull_request') WHERE name IN ('assignees', 'commit_trailers') ORDER BY name").all();
    expect(cols).toEqual([{ name: 'assignees', nn: 0 }, { name: 'commit_trailers', nn: 0 }]);
  });

  it('round-trips both, in order, with the account kinds', async () => {
    const d = detail(20, { assignees: [ME, BOT], commitTrailers: ['Co-Authored-By: Claude <noreply@example.test>', 'Signed-off-by: Ada'] });
    await put(d);
    const got = (await prs().get(key(20)))?.detail;
    expect(got?.assignees).toEqual([ME, BOT]);
    expect(got?.commitTrailers).toEqual(['Co-Authored-By: Claude <noreply@example.test>', 'Signed-off-by: Ada']);
  });

  it('reads an empty list back as empty, not as unknown', async () => {
    await put(detail(21, { assignees: [], commitTrailers: [] }));
    const got = (await prs().get(key(21)))?.detail;
    expect(got?.assignees).toEqual([]);
    expect(got?.commitTrailers).toEqual([]);
    expect(db.prepare('SELECT assignees, commit_trailers FROM pull_request WHERE pr_key = ?').get(key(21))).toEqual({ assignees: '[]', commit_trailers: '[]' });
  });

  it('reads a PR the platform gave neither for as absent, never as an empty list, and a rewrite without them clears them', async () => {
    await put(detail(22));
    const first = (await prs().get(key(22)))?.detail;
    expect(first).not.toHaveProperty('assignees');
    expect(first).not.toHaveProperty('commitTrailers');
    expect(db.prepare('SELECT assignees, commit_trailers FROM pull_request WHERE pr_key = ?').get(key(22))).toEqual({ assignees: null, commit_trailers: null });
    await put(detail(22, { assignees: [ME], commitTrailers: ['a: b'] }));
    await put(detail(22));
    expect((await prs().get(key(22)))?.detail).not.toHaveProperty('commitTrailers');
  });

  it('reads a row cached before the migration as absent', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'prdash-sync-'));
    try {
      const old = await openStorage({ dataDir: dir, migrations: MIGRATIONS.slice(0, 14), appVersion: '0.9.0', now: () => T0 });
      await createSqliteSourceStore({ db: old.db }).put(source);
      await createSqliteSourceStore({ db: old.db }).putNodes([org, repo]);
      const before = detail(23);
      // The row as the previous version wrote it: every column but the two new ones.
      old.db.prepare(
        `INSERT INTO pull_request (pr_key, source_id, scope_key, platform_id, repo, number, author_id, author_login, author_name, author_kind, state, draft, title, body,
           base_ref, head_ref, head_sha, created_at, updated_at, closed_at, merged_at, mergeable, labels, fetched_at, stale_since)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 0, ?, ?, ?, ?, ?, ?, ?, NULL, NULL, NULL, '[]', ?, NULL)`,
      ).run(before.prKey, SRC, REPO, before.platformId, before.repo, 23, ME.platformUserId, ME.login, null, ME.kind, 'open', 't', 'b', 'main', 'h', 'c'.repeat(40), 1, 2, T0);
      old.db.close();
      const opened = await openStorage({ dataDir: dir, migrations: MIGRATIONS, appVersion: '1.0.0', now: () => T0 });
      try {
        const got = (await createSqlitePullRequestStore({ db: opened.db, now: () => T0 }).get(key(23)))?.detail;
        expect(got).toBeDefined();
        expect(got).not.toHaveProperty('assignees');
        expect(got).not.toHaveProperty('commitTrailers');
      } finally {
        opened.db.close();
      }
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
});

describe('involvement', () => {
  it('keeps first sighting and moves the last, one row per reason, and unions reasons per PR', async () => {
    await put(detail(1));
    await put(detail(2));
    const inv = createSqliteInvolvementStore({ db });
    await inv.touch(key(1), 'U_me', ['review-requested', 'mentioned'], T0);
    await inv.touch(key(1), 'U_me', ['review-requested'], T0 + 60);
    await inv.touch(key(2), 'U_me', ['author'], T0 + 10);
    expect(await inv.forPr(key(1))).toEqual([
      { prKey: key(1), accountId: 'U_me', reason: 'mentioned', firstSeenAt: T0, lastSeenAt: T0 },
      { prKey: key(1), accountId: 'U_me', reason: 'review-requested', firstSeenAt: T0, lastSeenAt: T0 + 60 },
    ]);
    expect(await inv.forAccount('U_me')).toEqual([
      { prKey: key(1), reasons: ['mentioned', 'review-requested'], firstSeenAt: T0, lastSeenAt: T0 + 60 },
      { prKey: key(2), reasons: ['author'], firstSeenAt: T0 + 10, lastSeenAt: T0 + 10 },
    ]);
    expect(await inv.dropUnseen(SRC, 'U_me', T0 + 30)).toBe(2);
    expect(await inv.forPr(key(1))).toHaveLength(1);
  });

  it('refuses a PR that is not cached, and follows an old key', async () => {
    const inv = createSqliteInvolvementStore({ db });
    await expect(inv.touch(key(7), 'U_me', ['author'], T0)).rejects.toThrow(/cache it/);
    await put(detail(1));
    const b = key(1, 'gh:github.com/acme/b');
    await prs().rekey(key(1), b);
    await inv.touch(key(1), 'U_me', ['author'], T0);
    expect((await inv.forPr(b)).map((r) => r.prKey)).toEqual([b]);
  });
});

function identity(over: Partial<SourceIdentityRow> = {}): SourceIdentityRow {
  return {
    sourceId: SRC, login: 'me', platformUserId: 'U_me', email: 'me@example.test', emailVerified: true, displayName: 'Me Myself', kind: 'person',
    groupsReadable: false, scopesSeen: ['repo', 'read:org'], observedAt: T0, ...over,
  };
}

describe('identity and groups', () => {
  it('round-trips an identity, including unknowns as null, and replaces on a second observation', async () => {
    const s = createSqliteSourceIdentityStore({ db });
    expect(await s.get(SRC)).toBeUndefined();
    await s.put(identity());
    expect(await s.get(SRC)).toEqual(identity());
    const unknown = identity({ email: null, emailVerified: null, displayName: null, groupsReadable: null, scopesSeen: [], observedAt: T0 + 1 });
    await s.put(unknown);
    expect(await s.get(SRC)).toEqual(unknown);
  });

  it('replaces a source groups with exactly the ones given', async () => {
    const s = createSqliteSourceIdentityStore({ db });
    const g = (ref: string, over = {}) => ({ sourceId: SRC, groupRef: ref, name: `acme/${ref}`, kind: 'team' as const, parent: null, members: ['bob', 'cat'] as readonly string[] | null, observedAt: T0, ...over });
    await s.replaceGroups(SRC, [g('core'), g('web', { parent: 'core', members: null })]);
    expect((await s.groups(SRC)).map((x) => [x.groupRef, x.parent, x.members])).toEqual([['core', null, ['bob', 'cat']], ['web', 'core', null]]);
    await s.replaceGroups(SRC, [g('web')]);
    expect((await s.groups(SRC)).map((x) => x.groupRef)).toEqual(['web']);
  });
});

describe('sync state', () => {
  const cycle = (id: string, over: Partial<SyncCycleRow> = {}): SyncCycleRow => ({
    id, sourceId: SRC, startedAt: T0, finishedAt: null, state: 'running', partialReason: null, resumeAt: null, prsChanged: 0, events: 0, apiCalls: 0,
    rateRemaining: null, trigger: 'scheduled', correlationId: `corr-${id}`, ...over,
  });

  it('round-trips cursors per source, scope and kind, and clears one scope or all', async () => {
    const s = createSqliteSyncStateStore({ db });
    const c = { sourceId: SRC, scopeKey: REPO, kind: 'changes', cursorAt: T0, cursorToken: 'page-2', lastFullAt: T0 - 9, overlapMs: 120000 };
    await s.putCursor(c);
    await s.putCursor({ ...c, scopeKey: ORG, cursorToken: null, cursorAt: null, lastFullAt: null });
    expect(await s.getCursor(SRC, REPO, 'changes')).toEqual(c);
    expect(await s.getCursor(SRC, REPO, 'involvement')).toBeUndefined();
    await s.putCursor({ ...c, cursorAt: T0 + 1 });
    expect((await s.getCursor(SRC, REPO, 'changes'))?.cursorAt).toBe(T0 + 1);
    await s.clearCursors(SRC, REPO);
    expect(await s.getCursor(SRC, REPO, 'changes')).toBeUndefined();
    expect(await s.getCursor(SRC, ORG, 'changes')).toBeDefined();
    await s.clearCursors(SRC);
    expect(await s.getCursor(SRC, ORG, 'changes')).toBeUndefined();
  });

  it('round-trips the rate budget and replaces it', async () => {
    const s = createSqliteSyncStateStore({ db });
    const b = { sourceId: SRC, limit: 5000, remaining: 4000, used: 1000, resetAt: T0 + 3600000, resumeAt: null, observedAt: T0, kind: 'primary' as const };
    await s.putBudget(b);
    expect(await s.getBudget(SRC)).toEqual(b);
    await s.putBudget({ ...b, remaining: 0, resumeAt: T0 + 60000, kind: 'secondary' });
    expect(await s.getBudget(SRC)).toMatchObject({ remaining: 0, resumeAt: T0 + 60000, kind: 'secondary' });
  });

  it('records cycles, finishes them by patch, and answers latest, latest ok and recent', async () => {
    const s = createSqliteSyncStateStore({ db });
    await s.startCycle(cycle('c1'));
    await s.finishCycle('c1', { state: 'ok', finishedAt: T0 + 10, prsChanged: 3, events: 7, apiCalls: 12, rateRemaining: 4900 });
    await s.startCycle(cycle('c2', { startedAt: T0 + 100, trigger: 'manual' }));
    await s.finishCycle('c2', { state: 'partial', finishedAt: T0 + 110, partialReason: 'rate-limit', resumeAt: T0 + 5000 });
    await s.startCycle(cycle('c3', { startedAt: T0 + 200 }));
    expect(await s.cycle('c1')).toEqual(cycle('c1', { state: 'ok', finishedAt: T0 + 10, prsChanged: 3, events: 7, apiCalls: 12, rateRemaining: 4900 }));
    expect((await s.latestCycle(SRC))?.id).toBe('c3');
    expect((await s.latestOkCycle(SRC))?.id).toBe('c1');
    expect((await s.recentCycles(SRC, 2)).map((c) => c.id)).toEqual(['c3', 'c2']);
    expect(await s.latestCycle('nope')).toBeUndefined();
    await expect(s.finishCycle('missing', { state: 'ok' })).rejects.toThrow(/does not exist/);
    expect(await s.pruneCycles(T0 + 150)).toBe(2);
    expect((await s.recentCycles(SRC, 10)).map((c) => c.id)).toEqual(['c3']);
  });

  it('never prunes a cycle that is still running', async () => {
    const s = createSqliteSyncStateStore({ db });
    await s.startCycle(cycle('old'));
    expect(await s.pruneCycles(T0 + 1)).toBe(0);
  });
});

describe('writes join the caller transaction', () => {
  it('a PR written inside an outer transaction is dropped with it', async () => {
    const outer = db.transaction(() => {
      void put(detail(1));
      throw new Error('abort');
    });
    expect(() => outer()).toThrow('abort');
    expect(await prs().get(key(1))).toBeUndefined();
  });
});

afterEach(() => {
  db.close();
});
