/* eslint-disable @typescript-eslint/no-explicit-any */
import type { ChangeEvent, ExternalEventKind } from '@prdash/contracts';
import { Secret, createLoggerFactory, memoryDestination } from '@prdash/core';
import { createFixedClock as adoClock, createMockAdo, type MockAdo } from '@prdash/mock-ado';
import { createFixedClock as githubClock, createMockGithub, type MockGithub } from '@prdash/mock-github';
import { loadScenario } from '@prdash/mock-shared';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { createAdoConnector, createGithubConnector } from '../src/sections/connectors/index.js';
import {
  createSqliteEventLog, createSqliteInvolvementStore, createSqlitePullRequestStore, createSqliteSourceIdentityStore, createSqliteSourceStore, createSqliteSyncStateStore, createUnitOfWork, openMemoryStorage, registerStorageRepositories, type Db,
} from '../src/sections/storage/index.js';
import { adoPlatform, createCycle, createPrCache, createSourcesService, githubPlatform, type Cycle, type PrCache } from '../src/sections/sync/index.js';

// F01 T020 (AC-F01-2.3, AC-F01-2.4): the nine kinds of change event, each played on both mock platforms, with the real connectors
// and the real poll. Someone else does the thing on the platform (the mock's own write routes, as another person would); the
// user's source then polls; exactly one event of that kind is in the log, and further polls add none. A new comment is one event
// across two polls.

const OWNER = 'owner-1';
const T0 = Date.UTC(2026, 2, 2, 10);
const MIN = 60_000;
const KINDS: readonly ExternalEventKind[] = ['pr.opened', 'pr.pushed', 'comment.added', 'mention.received', 'review.requested', 'vote.changed', 'check.changed', 'pr.merged', 'pr.closed'];

const sha = (c: string): string => c.repeat(40).slice(0, 40);
const iso = (ms: number): string => new Date(ms).toISOString().replace(/\.\d{3}Z$/, 'Z');

let github: MockGithub;
let ado: MockAdo;
let ghTime: ReturnType<typeof githubClock>;
let adoTime: ReturnType<typeof adoClock>;
let db: Db;
let now = T0;
let counter = 0;
let cycle: Cycle;
let cache: PrCache;
let ghId = '';
let adoId = '';
let adoMe = '';
let ghUrlBase = '';

beforeEach(async () => {
  now = T0;
  counter = 0;
  const scenario = JSON.parse(JSON.stringify(loadScenario('default')));
  ghTime = githubClock(T0);
  adoTime = adoClock(T0);
  github = await createMockGithub({ scenario, clock: ghTime, logDestination: memoryDestination() });
  ghUrlBase = await github.listen(0);
  ado = await createMockAdo({ scenario, flavor: 'services', clock: adoTime, logDestination: memoryDestination() });
  const adoUrl = await ado.listen(0);
  db = openMemoryStorage();
  const ulid = (): never => `ULID${String(++counter).padStart(8, '0')}` as never;
  const registry = createUnitOfWork(db);
  registerStorageRepositories(registry, { now: () => now, ulid, localDay: () => '2026-03-02' });
  const logs = createLoggerFactory({ destination: memoryDestination(), level: 'debug' });
  const connectors = { list: () => [createGithubConnector({ logs }), createAdoConnector({ logs })] };
  const credentials = { tokenSource: (src: { sourceId: string }) => ({ getToken: () => Promise.resolve(new Secret(src.sourceId.startsWith('ado:') ? 'mock-ado-pat-tomas' : 'mock-token-priya')) }) };
  const sourceStore = createSqliteSourceStore({ db });
  const identities = createSqliteSourceIdentityStore({ db });
  const sources = createSourcesService({ stores: { sources: sourceStore, identities }, unitOfWork: registry.forSection('sync'), connectors, platforms: [githubPlatform, adoPlatform], credentials, ownerId: OWNER, now: () => now });
  cache = createPrCache({ unitOfWork: registry.unitOfWork(), stores: { pullRequests: createSqlitePullRequestStore({ db, now: () => now }), involvement: createSqliteInvolvementStore({ db }) }, now: () => now });
  cycle = createCycle({
    stores: { sources: sourceStore, identities, state: createSqliteSyncStateStore({ db }) },
    unitOfWork: registry.unitOfWork(),
    cache,
    connectors, credentials,
    excluded: () => Promise.resolve(false),
    reservePercent: () => Promise.resolve(10),
    now: () => now, ulid,
  });
  ghId = (await sources.add({ platform: 'github', edition: 'ghes', url: ghUrlBase })).source.id;
  adoId = (await sources.add({ platform: 'ado', edition: 'ado-services', url: `${adoUrl}/contoso` })).source.id;
  adoMe = (await identities.get(adoId))?.platformUserId ?? '';
});
afterEach(async () => {
  await github.close();
  await ado.close();
  db.close();
});

const poll = async (sourceId: string): Promise<void> => {
  const result = await cycle.run(sourceId, { trigger: 'scheduled', signal: new AbortController().signal });
  expect(result).toMatchObject({ state: 'ok' });
};
/** Five minutes pass on every clock, then the source is polled. */
const later = async (sourceId: string): Promise<void> => {
  now += 5 * MIN;
  ghTime.set(now);
  adoTime.set(now);
  await poll(sourceId);
};
const log = (): Promise<ChangeEvent[]> => createSqliteEventLog({ db, now: () => now, ulid: () => `X${++counter}` as never }).readAfter(0, 10_000);
/** The news of one source, not the history of its first sync and not its own cycle records. */
const news = async (sourceId: string): Promise<ChangeEvent[]> => (await log()).filter((e) => e.sourceId === sourceId && !e.backfill && !e.kind.startsWith('sync.'));
const ofKind = (list: readonly ChangeEvent[], kind: ExternalEventKind): ChangeEvent[] => list.filter((e) => e.kind === kind);

/** Someone else, on GitHub (tomas-berg; the user is priya-raman). */
const asTomas = async (method: 'POST' | 'PUT' | 'PATCH' | 'DELETE', url: string, payload?: unknown): Promise<any> => {
  const res = await github.app.inject({ method, url, headers: { authorization: 'Bearer mock-token-tomas' }, ...(payload === undefined ? {} : { payload: payload as object }) });
  expect(res.statusCode, `${method} ${url}: ${res.body}`).toBeLessThan(300);
  return res.json();
};
const WEB = '/repos/contoso/web-app';
const ghPr = (number: number) => github.world.repos.find((r) => r.name === 'web-app')?.prs.find((p) => p.number === number) as MockGithub['world']['repos'][number]['prs'][number];

/** Someone else, on Azure DevOps (priya-raman; the user is tomas-berg). */
const BILLING = '/contoso/Billing%20Platform/_apis/git/repositories/billing-api/pullrequests';
const asPriya = async (method: 'POST' | 'PUT' | 'PATCH', path: string, payload: unknown): Promise<any> => {
  const res = await ado.app.inject({ method, url: `${path}?api-version=7.1`, headers: { authorization: `Basic ${Buffer.from(':mock-ado-pat-priya').toString('base64')}` }, payload: payload as object });
  expect(res.statusCode, `${method} ${path}: ${res.body}`).toBeLessThan(300);
  return res.json();
};
const adoPr = (id: number) => ado.world.allPrs().find((x) => x.pr.id === id)?.pr as MockAdo['world']['projects'][number]['repos'][number]['prs'][number];
const identity = (key: string): string => ado.world.identities.get(key)?.id ?? '';
/** Every event is about the PR that ends in this number. */
const about = (suffix: string) => (events: readonly ChangeEvent[]): boolean => events.length > 0 && events.every((e) => e.prKey?.endsWith(suffix) === true);

interface Play {
  kind: ExternalEventKind;
  /** What another person does at `now`. */
  act(): Promise<void>;
  /** The PR the event is about, as the source names it. */
  pr(events: readonly ChangeEvent[]): boolean;
}

const GH_PLAYS: Play[] = [
  {
    kind: 'pr.opened',
    act: async () => {
      const repo = github.world.repos.find((r) => r.name === 'web-app') as MockGithub['world']['repos'][number];
      const fresh = structuredClone(ghPr(102));
      Object.assign(fresh, { id: 99_001, number: 150, title: 'Add the audit trail', headRef: 'feature/audit', headSha: sha('e'), createdAt: iso(now), updatedAt: iso(now), reviews: [], reviewComments: [], issueComments: [], checks: [], statuses: [], requestedReviewers: [] });
      repo.prs.push(fresh);
    },
    pr: about('#150'),
  },
  {
    kind: 'pr.pushed',
    act: async () => {
      const pr = ghPr(102);
      pr.headSha = sha('d');
      pr.commits += 1;
      pr.updatedAt = iso(now);
    },
    pr: about('#102'),
  },
  { kind: 'comment.added', act: async () => void (await asTomas('POST', `${WEB}/issues/102/comments`, { body: 'Please add a test.' })), pr: about('#102') },
  { kind: 'mention.received', act: async () => void (await asTomas('POST', `${WEB}/issues/102/comments`, { body: '@priya-raman can you look at this?' })), pr: about('#102') },
  { kind: 'review.requested', act: async () => void (await asTomas('POST', `${WEB}/pulls/102/requested_reviewers`, { reviewers: ['jun-takeda'] })), pr: about('#102') },
  { kind: 'vote.changed', act: async () => void (await asTomas('POST', `${WEB}/pulls/102/reviews`, { event: 'APPROVE' })), pr: about('#102') },
  {
    kind: 'check.changed',
    act: async () => {
      const pr = ghPr(102);
      pr.checks.push({ id: 55_001, name: 'integration', status: 'completed', conclusion: 'success', startedAt: iso(now - MIN), completedAt: iso(now), app: 'actions' });
      pr.updatedAt = iso(now);
    },
    pr: about('#102'),
  },
  {
    kind: 'pr.merged',
    act: async () => {
      Object.assign(ghPr(102), { draft: false, mergeable: true }); // the scenario's PR is a draft with a conflict; here it was readied and fixed
      await asTomas('PUT', `${WEB}/pulls/102/merge`, {});
    },
    pr: about('#102'),
  },
  { kind: 'pr.closed', act: async () => void (await asTomas('PATCH', `${WEB}/pulls/102`, { state: 'closed' })), pr: about('#102') },
];

const ADO_PLAYS: Play[] = [
  {
    kind: 'pr.opened',
    act: async () => {
      const repo = ado.world.projects[0]?.repos.find((r) => r.name === 'billing-api') as MockAdo['world']['projects'][number]['repos'][number];
      const fresh = structuredClone(adoPr(2002));
      Object.assign(fresh, { id: 2099, title: 'Add the audit trail', isDraft: false, creationDate: iso(now), threads: [] });
      fresh.iterations.forEach((it) => Object.assign(it, { createdDate: iso(now) }));
      repo.prs.push(fresh);
    },
    pr: about('!2099'),
  },
  {
    kind: 'pr.pushed',
    act: async () => {
      const pr = adoPr(2002);
      const last = pr.iterations.at(-1) as (typeof pr.iterations)[number];
      pr.iterations.push({ ...structuredClone(last), id: last.id + 1, createdDate: iso(now), reason: 'push', description: 'Address review', sourceCommit: sha('c') });
    },
    pr: about('!2002'),
  },
  { kind: 'comment.added', act: async () => void (await asPriya('POST', `${BILLING}/2002/threads`, { comments: [{ parentCommentId: 0, content: 'Please add a test.', commentType: 1 }], status: 1 })), pr: about('!2002') },
  { kind: 'mention.received', act: async () => void (await asPriya('POST', `${BILLING}/2002/threads`, { comments: [{ parentCommentId: 0, content: `@<${adoMe}> can you look at this?`, commentType: 1 }], status: 1 })), pr: about('!2002') },
  {
    kind: 'review.requested',
    act: async () => {
      await asPriya('POST', `${BILLING}/2002/reviewers`, [{ id: identity('jun-takeda'), isRequired: false }]);
    },
    pr: about('!2002'),
  },
  {
    kind: 'vote.changed',
    act: async () => {
      await asPriya('PUT', `${BILLING}/2002/reviewers/${identity('priya-raman')}`, { vote: 10 });
    },
    pr: about('!2002'),
  },
  {
    kind: 'check.changed',
    act: async () => {
      // The mock has no route to post a status; a build system posts one and Azure DevOps leaves a system thread for it.
      const pr = adoPr(2002);
      pr.statuses.push({ name: 'integration', genre: 'ci', state: 'succeeded', createdDate: iso(now) });
      pr.threads.push({
        id: 900, status: 'closed', filePath: null, line: null, iteration: null, properties: { CodeReviewThreadType: 'StatusUpdate' },
        comments: [{ id: 1, parentCommentId: 0, author: 'priya-raman', content: 'integration succeeded', publishedDate: iso(now), commentType: 'system' }],
      });
    },
    pr: about('!2002'),
  },
  {
    kind: 'pr.merged',
    act: async () => {
      // Completing goes through policies and a merge in a repository; what the poll sees is the PR completed.
      const pr = adoPr(2002);
      Object.assign(pr, { status: 'completed', isDraft: false, closedDate: iso(now), closedBy: 'priya-raman', mergeStatus: 'succeeded' });
    },
    pr: about('!2002'),
  },
  { kind: 'pr.closed', act: async () => void (await asPriya('PATCH', `${BILLING}/2002`, { status: 'abandoned' })), pr: about('!2002') },
];

describe('the nine kinds of change event', () => {
  it('are the nine of AC-F01-2.4', () => {
    expect(new Set(GH_PLAYS.map((p) => p.kind))).toEqual(new Set(KINDS));
    expect(new Set(ADO_PLAYS.map((p) => p.kind))).toEqual(new Set(KINDS));
  });

  for (const [name, plays, source] of [['GitHub', GH_PLAYS, () => ghId], ['Azure DevOps', ADO_PLAYS, () => adoId]] as const) {
    describe(`on ${name}`, () => {
      for (const play of plays) {
        it(`[AC-F01-2.4] ${play.kind}: exactly one event when it happens, and none more when the poll runs again`, async () => {
          const id = source();
          await poll(id);
          expect(await news(id)).toEqual([]);

          await play.act();
          await later(id);
          const once = ofKind(await news(id), play.kind);
          expect(once, `events of ${play.kind}`).toHaveLength(1);
          expect(play.pr(once)).toBe(true);

          await later(id);
          await later(id);
          expect(ofKind(await news(id), play.kind)).toHaveLength(1);
        });
      }
    });
  }
});

/** Every comment the cache holds for the PR the news is about. */
const cachedComments = async (event: ChangeEvent): Promise<string[]> => {
  const held = await cache.get(event.prKey as never);
  return (held?.detail.threads ?? []).flatMap((t) => t.comments.map((c) => c.body));
};

describe('a new comment', () => {
  it('[AC-F01-2.3] appears in the cache and is one comment event across two polls, on GitHub', async () => {
    await poll(ghId);
    const key = (await cache.list()).find((p) => p.prKey.endsWith('/contoso/web-app#102'))?.prKey;
    expect(key, 'the PR is cached after the first poll').toBeDefined();
    const before = await cache.get(key as never);
    expect(before).toBeDefined();
    expect((before?.detail.threads ?? []).flatMap((t) => t.comments.map((c) => c.body))).not.toContain('Please add a test.');
    await asTomas('POST', `${WEB}/issues/102/comments`, { body: 'Please add a test.' });
    await later(ghId);
    const [added, ...rest] = ofKind(await news(ghId), 'comment.added');
    expect(rest).toEqual([]);
    expect(await cachedComments(added as ChangeEvent)).toContain('Please add a test.');
    await later(ghId);
    expect(ofKind(await news(ghId), 'comment.added')).toHaveLength(1);
    expect(await cachedComments(added as ChangeEvent)).toContain('Please add a test.');
  });

  it('[AC-F01-2.3] appears in the cache and is one comment event across two polls, on Azure DevOps', async () => {
    await poll(adoId);
    const key = (await cache.list()).find((p) => p.prKey.endsWith('#2002') || p.prKey.endsWith('!2002'))?.prKey;
    expect(key, 'the PR is cached after the first poll').toBeDefined();
    expect((await cache.get(key as never))?.detail.threads.flatMap((t) => t.comments.map((c) => c.body))).not.toContain('Please add a test.');
    await asPriya('POST', `${BILLING}/2002/threads`, { comments: [{ parentCommentId: 0, content: 'Please add a test.', commentType: 1 }], status: 1 });
    await later(adoId);
    const [added, ...rest] = ofKind(await news(adoId), 'comment.added');
    expect(rest).toEqual([]);
    expect(await cachedComments(added as ChangeEvent)).toContain('Please add a test.');
    await later(adoId);
    expect(ofKind(await news(adoId), 'comment.added')).toHaveLength(1);
    expect(await cachedComments(added as ChangeEvent)).toContain('Please add a test.');
  });

  it('is not an event of the other source', async () => {
    await poll(ghId);
    await poll(adoId);
    await asTomas('POST', `${WEB}/issues/102/comments`, { body: 'Please add a test.' });
    await later(ghId);
    await later(adoId);
    expect(ofKind(await news(adoId), 'comment.added')).toHaveLength(0);
  });
});
