import { chmodSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { PrKey, PullRequestDetail, Principal, Ulid } from '@prdash/contracts';
import { TOKEN_PATTERNS, createLoggerFactory, memoryDestination } from '@prdash/core';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { composeCredentials } from '../src/credentials-wiring.js';
import { createActivity } from '../src/sections/activity/index.js';
import type { CredentialsService } from '../src/sections/credentials/index.js';
import {
  createSqliteActivityStore, createSqliteEventLog, createSqlitePullRequestStore, createSqliteSourceStore, createUlids, openMemoryStorage, type Db,
} from '../src/sections/storage/index.js';

// F12 T019 to T021 (AC-F12-4.1, AC-F12-4.2) on the real composition: a real file with a real mode, the database, the event log and
// Activity. A file others can read is a warning; a credential ending within 14 days is listed with the open PRs that depend on it;
// each change is one event, and Activity gets one entry per credential per day with the name and id and nothing else.

const NOW = Date.UTC(2026, 11, 17, 12);
const DAY = 86_400_000;
const SRC = 'gh:github.contoso.test';
const PRINCIPAL: Principal = { id: 'OWNER00000000000000000000' as Ulid, kind: 'local' };

let dir = '';
let db: Db;
let clock = NOW;
let service: CredentialsService;
let file = '';

beforeEach(async () => {
  clock = NOW;
  dir = mkdtempSync(join(tmpdir(), 'prdash-cred-warn-'));
  file = join(dir, 'github-token');
  writeFileSync(file, 'mock-token-priya\n', { mode: 0o600 });
  chmodSync(file, 0o600);
  db = openMemoryStorage();
  const ulid = createUlids({ now: () => clock }) as () => Ulid;
  service = composeCredentials(
    { env: { PATH: join(dir, 'no-tools'), HOME: dir }, now: () => clock, home: dir, platform: 'linux' },
    { db, ulid, principal: PRINCIPAL, dataDir: dir, logs: createLoggerFactory({ destination: memoryDestination(), level: 'debug' }) },
  );
});
afterEach(() => {
  db.close();
  rmSync(dir, { recursive: true, force: true });
});

const events = async () => (await createSqliteEventLog({ db, now: () => clock, ulid: createUlids({ now: () => clock }) as () => Ulid }).readAfter(0, 100)).filter((e) => e.kind === 'credential.status.changed');
const entries = () => createActivity({ store: createSqliteActivityStore(db), clock: { now: () => clock, localDay: () => '2026-12-17' }, ids: { ulid: createUlids({ now: () => clock }) as () => Ulid } }).query.list(PRINCIPAL, { kinds: ['credentials'], limit: 50 });

describe('permission warnings on a real file @AC-F12-4.1', () => {
  it('warns when the file can be read by others, names the mode, and clears when it is fixed', async () => {
    const { credential } = await service.create({ name: 'Contoso token file', scopeRef: SRC, purpose: 'api', kind: 'file', locator: file });
    expect((await service.list())[0]?.status).toBeUndefined();
    chmodSync(file, 0o644);
    expect((await service.list())[0]?.status).toMatchObject({ permsWarning: 'world-readable', permsMode: '0644' });
    chmodSync(file, 0o640);
    expect(await service.recordStatus(credential.id, { lastTestAt: clock, lastResult: 'ok' })).toMatchObject({ permsWarning: 'group-readable', permsMode: '0640' });
    chmodSync(file, 0o600);
    expect((await service.list())[0]?.status).toMatchObject({ permsWarning: null, permsMode: null });
    expect((await events()).filter((e) => e.payload['change'] === 'permissions').map((e) => e.payload['warning'])).toEqual(['world-readable', 'group-readable', 'none']);
  });
});

const openPr = (n: number, repo: string, state: 'open' | 'merged' = 'open'): PullRequestDetail => ({
  prKey: `${repo}#${n}` as PrKey, platformId: `PR_${n}`, repo: repo.split('/').slice(1).join('/'), number: n, state, draft: false, title: `Change ${n}`, body: '',
  author: { platformUserId: 'U_a', login: 'amira', kind: 'person' }, baseRef: 'main', headRef: `f/${n}`, headSha: 'a'.repeat(40), createdAt: NOW - 5000, updatedAt: NOW - 1000,
  mergeable: 'unknown', labels: [], reviewers: [], threads: [], votes: [], checks: [], policies: [], revisions: [], files: [], workItems: [],
} as unknown as PullRequestDetail);

describe('expiry and what depends on it @AC-F12-4.2', () => {
  it('lists an expiring credential with the open PRs under its source, and not the merged ones or another source\'s', async () => {
    await createSqliteSourceStore({ db }).put({ id: SRC, ownerId: PRINCIPAL.id, platform: 'github', baseUrl: 'https://github.contoso.test', edition: 'ghes', displayName: 'Contoso', addedAt: NOW, lastDiscoveredAt: null, access: 'ok' });
    await createSqliteSourceStore({ db }).put({ id: 'gh:other.test', ownerId: PRINCIPAL.id, platform: 'github', baseUrl: 'https://other.test', edition: 'ghes', displayName: 'Other', addedAt: NOW, lastDiscoveredAt: null, access: 'ok' });
    const prs = createSqlitePullRequestStore({ db, now: () => NOW });
    for (const [n, repo, state, source] of [[1, `${SRC}/contoso/web`, 'open', SRC], [2, `${SRC}/contoso/api`, 'open', SRC], [3, `${SRC}/contoso/web`, 'merged', SRC], [4, 'gh:other.test/acme/x', 'open', 'gh:other.test']] as const) {
      await prs.upsert({ detail: openPr(n, repo, state), sourceId: source, scopeKey: repo, fetchedAt: NOW });
    }
    const { credential } = await service.create({ name: 'Contoso token file', scopeRef: SRC, purpose: 'api', kind: 'file', locator: file, expiresAt: NOW + 5 * DAY });
    await service.create({ name: 'Far token', scopeRef: 'gh:far.test', purpose: 'api', kind: 'file', locator: file, expiresAt: NOW + 90 * DAY });
    expect(await service.expiringCredentials(NOW)).toEqual([
      { credentialId: credential.id, name: 'Contoso token file', scopeRef: SRC, expiresAt: NOW + 5 * DAY, state: 'expiring', daysLeft: 5, openPrs: 2, critical: true },
    ]);
  });

  it('is critical only when something depends on it', async () => {
    await service.create({ name: 'Unused token', scopeRef: SRC, purpose: 'api', kind: 'file', locator: file, expiresAt: NOW - DAY });
    expect(await service.expiringCredentials(NOW)).toMatchObject([{ state: 'expired', openPrs: 0, critical: false }]);
  });
});

describe('events and Activity @AC-F12-4.2', () => {
  it('records one Activity entry per credential per day, named by name and id, and one event for each state of an expiry', async () => {
    const { credential } = await service.create({ name: 'Contoso token file', scopeRef: SRC, purpose: 'api', kind: 'file', locator: file, expiresAt: NOW + 3 * DAY });
    await service.list();
    await service.list();
    expect((await entries()).map((e) => [e.subject, e.data])).toEqual([[credential.id, { kind: 'credentials', ref: `Contoso token file (${credential.id})`, event: 'expiring' }]]);
    clock += DAY;
    await service.list();
    expect(await entries()).toHaveLength(2);
    expect((await events()).filter((e) => e.payload['change'] === 'expiry')).toHaveLength(1);
  });

  it('an unreadable file is one unavailable entry, and a Test that was refused is one failed entry', async () => {
    const { credential } = await service.create({ name: 'Contoso token file', scopeRef: SRC, purpose: 'api', kind: 'file', locator: join(dir, 'missing') });
    const source = await service.tokenSource(credential.id);
    await expect(source.getToken()).rejects.toThrow();
    await expect(source.getToken()).rejects.toThrow();
    await service.recordStatus(credential.id, { lastTestAt: clock, lastResult: 'rejected', lastResultDetail: 'The platform rejected this credential.' });
    expect((await entries()).map((e) => e.data.kind === 'credentials' ? e.data.event : '').sort()).toEqual(['failed', 'unavailable']);
  });

  it('holds no path and no secret: the Activity text, the entries and the events pass the scan', async () => {
    await service.create({ name: 'Contoso token file', scopeRef: SRC, purpose: 'api', kind: 'file', locator: file, expiresAt: NOW + DAY });
    await service.list();
    const text = JSON.stringify([await entries(), await events()]);
    expect(text).toContain('Contoso token file');
    expect(text).not.toContain(dir);
    expect(text).not.toContain('mock-token-priya');
    for (const { pattern } of TOKEN_PATTERNS) expect(new RegExp(pattern.source, pattern.flags.replace('g', '')).test(text)).toBe(false);
  });
});
