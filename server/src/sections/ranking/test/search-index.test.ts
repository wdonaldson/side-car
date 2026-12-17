import type { PrKey, PullRequestDetail, ScopeNodeRow, SourceRow } from '@prdash/contracts';
import { beforeEach, describe, expect, it } from 'vitest';
import {
  createSqliteEventLog, createSqlitePullRequestStore, createSqliteSearchIndex, createSqliteSourceStore, createUlids, MIGRATIONS, openMemoryStorage, RANKING_V9, toMatchQuery, type Db,
} from '../../storage/index.js';
import { catchUpSearchIndex, createSearchIndexConsumer, SEARCH_CONSUMER } from '../domain/search-index.js';

// F02 T016 (AC-F02-4.1): the derived search index. Fictional PRs; hostile text is indexed as text and never read as syntax.

const T0 = Date.UTC(2026, 5, 1, 12);
const SRC = 'gh:github.com';
const ORG = 'gh:github.com/acme';
const REPO = 'gh:github.com/acme/api';
const key = (n: number): PrKey => `${REPO}#${n}` as PrKey;
const person = (login: string, name?: string) => ({ platformUserId: `U_${login}`, login, ...(name === undefined ? {} : { displayName: name }), kind: 'person' as const });

const source: SourceRow = { id: SRC, ownerId: 'owner-1', platform: 'github', baseUrl: 'https://github.com', edition: 'github.com', displayName: 'GitHub', addedAt: T0, lastDiscoveredAt: null, access: 'ok' };
const org: ScopeNodeRow = { naturalKey: ORG, sourceId: SRC, level: 'org', parent: null, platformId: 'O_acme', name: 'acme', defaultBranch: null, archived: false, seenAt: T0, access: 'ok' };
const repo: ScopeNodeRow = { naturalKey: REPO, sourceId: SRC, level: 'repo', parent: ORG, platformId: 'R_api', name: 'api', defaultBranch: 'main', archived: false, seenAt: T0, access: 'ok' };

interface Doc { n: number; title?: string; author?: ReturnType<typeof person>; comments?: string[]; workItem?: { ref: string; title: string }; state?: 'open' | 'merged' | 'closed' }

function detail(d: Doc): PullRequestDetail {
  return {
    prKey: key(d.n), platformId: `PR_${d.n}`, repo: 'acme/api', number: d.n, state: d.state ?? 'open', draft: false, title: d.title ?? `Change ${d.n}`, body: '',
    author: d.author ?? person('riley', 'Riley Quinn'), baseRef: 'main', headRef: `f/${d.n}`, headSha: 'a'.repeat(40), createdAt: T0 - 5000, updatedAt: T0 - 1000,
    mergeable: 'mergeable', labels: [], reviewers: [],
    threads: (d.comments ?? []).length === 0 ? [] : [{ platformId: `TH_${d.n}`, kind: 'issue', resolved: false, outdated: false, comments: (d.comments ?? []).map((body, i) => ({ platformId: `C_${d.n}_${i}`, author: person('sam'), body, createdAt: T0 - 800 + i })) }],
    votes: [], checks: [], policies: [], revisions: [], files: [],
    workItems: d.workItem === undefined ? [] : [{ ref: d.workItem.ref, title: d.workItem.title, state: 'open', tags: [] }],
  } as PullRequestDetail;
}

let db: Db;
const put = (d: Doc) => createSqlitePullRequestStore({ db, now: () => T0 }).upsert({ detail: detail(d), sourceId: SRC, scopeKey: REPO, fetchedAt: T0 });
const index = () => createSqliteSearchIndex(db);

beforeEach(async () => {
  db = openMemoryStorage();
  await createSqliteSourceStore({ db }).put(source);
  await createSqliteSourceStore({ db }).putNodes([org, repo]);
});

describe('the migration', () => {
  it('is migration 9, owned by ranking, and an FTS5 table with the data model’s fields', () => {
    expect(MIGRATIONS.find((m) => m.version === 9)).toMatchObject({ section: 'ranking', up: RANKING_V9 });
    const cols = (db.prepare('PRAGMA table_info(search_doc)').all() as { name: string }[]).map((c) => c.name);
    expect(cols).toEqual(['pr_key', 'title', 'repo', 'number', 'author', 'work_item', 'comments']);
  });
});

describe('[AC-F02-4.1] what a query becomes', () => {
  it('is every word, each quoted and at the start of a word, so no search syntax gets through', () => {
    expect(toMatchQuery('retry  timeout')).toBe('"retry"* "timeout"*');
    expect(toMatchQuery('say "hi" OR NEAR(x) -y a*b:c')).toBe('"say"* """hi"""* "OR"* "NEAR(x)"* "-y"* "a*b:c"*');
    expect(toMatchQuery('  - " ')).toBe('');
    expect(toMatchQuery('')).toBe('');
  });
});

describe('[AC-F02-4.1] searching', () => {
  beforeEach(async () => {
    await put({ n: 1, title: 'Fix the retry loop', author: person('riley', 'Riley Quinn'), comments: ['Why not exponential backoff here?'], workItem: { ref: 'AB#4512', title: 'Flaky uploads' } });
    await put({ n: 2, title: 'Add dark theme', author: person('morgan', 'Morgan Lee'), comments: ['Looks good'] });
    await put({ n: 3, title: 'Docs: retry policy', author: person('riley', 'Riley Quinn') });
    await put({ n: 4, title: 'Old change', state: 'merged' });
    await index().rebuild();
  });
  const find = async (q: string) => (await index().search(q)).map((k) => Number(k.split('#')[1])).sort((a, b) => a - b);

  it('finds a PR by title, repo, number, author, work item and the text of its comments', async () => {
    expect(await find('retry')).toEqual([1, 3]);
    expect(await find('acme/api')).toEqual([1, 2, 3]);
    expect(await find('2')).toEqual([2]);
    expect(await find('#3')).toEqual([3]);
    expect(await find('morgan')).toEqual([2]);
    expect(await find('Quinn')).toEqual([1, 3]);
    expect(await find('AB#4512')).toEqual([1]);
    expect(await find('flaky')).toEqual([1]);
    expect(await find('exponential')).toEqual([1]);
  });

  it('wants every word, in any case, and a word matches the start of a word as it is typed', async () => {
    expect(await find('RETRY riley')).toEqual([1, 3]);
    expect(await find('retry exponential')).toEqual([1]);
    expect(await find('retry dark')).toEqual([]);
    expect(await find('expo')).toEqual([1]);
    expect(await find('xponential')).toEqual([]);
  });

  it('searches open PRs only, and a blank query matches nothing', async () => {
    expect(await find('old')).toEqual([]);
    expect(await find('   ')).toEqual([]);
    expect(await find('')).toEqual([]);
  });

  it('treats search syntax, quotes and punctuation as text and never throws', async () => {
    for (const q of ['"', '"unbalanced', 'retry AND', 'NEAR(', 'a OR', '*', '-', 'title:retry', '(retry', "it's", 'retry"; DROP TABLE search_doc; --', '^retry', 'x'.repeat(5000)]) {
      await expect(index().search(q)).resolves.toBeInstanceOf(Array);
    }
    expect(await find('title:retry')).toEqual([]); // a colon is text, not a column filter
    expect(await find('retry AND')).toEqual([]); // AND is a word that has to be there
    expect((db.prepare('SELECT count(*) AS n FROM search_doc').get() as { n: number }).n).toBe(3);
  });

  it('indexes text that looks like syntax or markup as plain text, and finds it by its words', async () => {
    await put({ n: 5, title: 'Handle "quotes" and <script>alert(1)</script> in names', comments: ['NEAR(a b) OR x*'] });
    await index().refresh([key(5)]);
    expect(await find('quotes')).toEqual([5]);
    expect(await find('script')).toEqual([5]);
    expect(await find('near')).toEqual([5]);
  });

  it('caps the answer at the limit', async () => {
    expect((await index().search('acme', 2)).length).toBe(2);
    expect(await index().search('acme', 0)).toEqual([]);
  });
});

describe('[AC-F02-4.1] keeping it in step with the cache', () => {
  it('refresh indexes a new PR, re-reads a changed one, and drops one that closed or is gone', async () => {
    await put({ n: 1, title: 'Fix the retry loop' });
    await index().refresh([key(1), key(99)]); // 99 is not in the cache: nothing to do
    expect(await index().search('retry')).toEqual([key(1)]);

    await put({ n: 1, title: 'Fix the backoff loop', comments: ['Now with jitter'] });
    await index().refresh([key(1)]);
    expect(await index().search('retry')).toEqual([]);
    expect(await index().search('jitter')).toEqual([key(1)]);

    await put({ n: 1, title: 'Fix the backoff loop', state: 'merged' });
    await index().refresh([key(1)]);
    expect(await index().search('backoff')).toEqual([]);
    expect((db.prepare('SELECT count(*) AS n FROM search_doc').get() as { n: number }).n).toBe(0);
  });

  it('keeps one row per PR however often it is refreshed', async () => {
    await put({ n: 1 });
    for (let i = 0; i < 3; i++) await index().refresh([key(1)]);
    expect((db.prepare('SELECT count(*) AS n FROM search_doc').get() as { n: number }).n).toBe(1);
  });

  it('rebuilds from the cache to the same index, whatever state it was in', async () => {
    for (let n = 1; n <= 5; n++) await put({ n, title: `Change ${n} retry`, comments: [`comment ${n}`] });
    await index().refresh([key(1), key(2)]);
    db.exec("INSERT INTO search_doc (pr_key, title) VALUES ('stale', 'ghost retry')"); // a row the cache knows nothing about
    const snapshot = () => (db.prepare('SELECT pr_key, title, repo, number, author, work_item, comments FROM search_doc ORDER BY pr_key').all());
    expect(await index().rebuild()).toBe(5);
    const first = snapshot();
    expect(first).toHaveLength(5);
    expect(await index().search('ghost')).toEqual([]);
    expect(await index().rebuild()).toBe(5);
    expect(snapshot()).toEqual(first);
  });
});

describe('the change-event consumer', () => {
  const ev = (seq: number, kind: 'pr.updated' | 'comment.added' | 'check.changed', prKey?: PrKey) => ({
    seq, id: `E${seq}` as never, sourceId: SRC, eventKey: `k${seq}`, kind, ...(prKey === undefined ? {} : { prKey }), ingestedAt: T0, backfill: false, payload: {},
  });

  it('refreshes each PR the events touch, once, and does nothing on a replay', async () => {
    await put({ n: 1, title: 'Alpha' });
    await put({ n: 2, title: 'Beta' });
    const seen: PrKey[][] = [];
    const consumer = createSearchIndexConsumer({ refresh: (k) => (seen.push([...k]), Promise.resolve()) });
    expect(consumer.name).toBe(SEARCH_CONSUMER);
    expect(consumer.kinds).toContain('comment.added');
    expect(consumer.kinds).not.toContain('check.changed');
    await consumer.handle([ev(1, 'pr.updated', key(1)), ev(2, 'comment.added', key(1)), ev(3, 'pr.updated', key(2)), ev(4, 'pr.updated')], { dryRun: false });
    expect(seen).toEqual([[key(1), key(2)]]);
    await consumer.handle([ev(5, 'pr.updated', key(1))], { dryRun: true });
    expect(seen).toHaveLength(1);
  });

  function logOf() {
    return createSqliteEventLog({ db, now: () => T0, ulid: createUlids({ now: () => T0 }) });
  }
  const append = (log: ReturnType<typeof logOf>, n: number, kind: 'pr.updated' | 'comment.added' | 'check.changed', pr: PrKey) =>
    log.append([{ sourceId: SRC, eventKey: `k${n}`, kind, prKey: pr, backfill: false, payload: {} }]);

  it('on its first run builds the index from the cache and starts at the end of the log; after that it follows the log', async () => {
    const log = logOf();
    await put({ n: 1, title: 'Alpha retry' });
    await append(log, 1, 'pr.updated', key(1));
    expect(await catchUpSearchIndex({ log, index: index() })).toBe(0);
    expect(await index().search('alpha')).toEqual([key(1)]);
    expect(await log.cursor(SEARCH_CONSUMER)).toBe(await log.lastSeq());

    await put({ n: 2, title: 'Beta retry' });
    await append(log, 2, 'pr.updated', key(2));
    await append(log, 3, 'check.changed', key(1)); // not text: skipped, but the cursor still passes it
    expect(await catchUpSearchIndex({ log, index: index(), batch: 1 })).toBe(2);
    expect((await index().search('retry')).sort()).toEqual([key(1), key(2)]);
    expect(await log.cursor(SEARCH_CONSUMER)).toBe(3);
    expect(await catchUpSearchIndex({ log, index: index() })).toBe(0);
  });

  it('does not move the cursor past a batch that failed, so the batch is repeated', async () => {
    const log = logOf();
    await put({ n: 1 });
    await append(log, 1, 'pr.updated', key(1));
    await catchUpSearchIndex({ log, index: index() });
    await append(log, 2, 'pr.updated', key(1));
    const failing = { ...index(), refresh: () => Promise.reject(new Error('disk full')) };
    await expect(catchUpSearchIndex({ log, index: failing })).rejects.toThrow('disk full');
    expect(await log.cursor(SEARCH_CONSUMER)).toBe(1);
    expect(await catchUpSearchIndex({ log, index: index() })).toBe(1);
    expect(await log.cursor(SEARCH_CONSUMER)).toBe(2);
  });
});
