import { Secret, createLoggerFactory, memoryDestination } from '@prdash/core';
import { createMockAdo } from '@prdash/mock-ado';
import { createMockGithub, type MockGithub, type Scenario } from '@prdash/mock-github';
import { loadScenario } from '@prdash/mock-shared';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createGithubConnector } from '../src/sections/connectors/index.js';
import {
  createSqliteInvolvementStore, createSqlitePullRequestStore, createSqliteSourceIdentityStore, createSqliteSourceStore, createSqliteSyncStateStore, createUnitOfWork, openMemoryStorage, registerStorageRepositories,
  type Db,
} from '../src/sections/storage/index.js';
import { createCycle, createPrCache, createSourcesService, githubPlatform } from '../src/sections/sync/index.js';

// The sync budgets (AC-F00-6.2, SC-F01-1, SC-F01-2, docs/architecture/quality-attributes.md), held by the real poller of F01 against
// the GitHub mock, reading the cost from the mock's own request log and `x-ratelimit-*` numbers, the ones a real client sees:
//   - at the user-scale (500 open PRs in 50 repos) one steady poll costs at most 100 requests, and at the default 5-minute interval
//     the app spends at most a quarter of the platform's hourly allowance, leaving the rest for the user's own tools;
//   - a full sync of the fixture set (50 PRs in 5 orgs) finishes in under 30 seconds (SC-F01-1);
//   - a steady-state poll of the fixture set spends under 10% of the hourly allowance (SC-F01-2). GitHub's search API has an allowance
//     of its own (30 a minute), so the share is of the core allowance, and the searches are held to that minute's allowance instead.

const REPOS = 50;
const PRS_PER_REPO = 10;
const MAX_REQUESTS_PER_CYCLE = 100;
const DEFAULT_INTERVAL_MINUTES = 5;
const MAX_SHARE_OF_HOURLY_LIMIT = 0.25;
const TOKEN = 'mock-token-priya';

/** Each PR last changed at a time of its own, ten minutes apart: a poll re-reads only what changed near the cursor, as a real queue does. */
const changedAt = (n: number): string => new Date(Date.UTC(2026, 1, 1) + n * 10 * 60_000).toISOString().replace('.000Z', 'Z');

/** The default scenario's people and orgs, with 50 repos of 10 open PRs each. */
function userScale(): Scenario {
  const base = JSON.parse(JSON.stringify(loadScenario('default'))) as Scenario;
  const repos = Array.from({ length: REPOS }, (_, r) => ({
    org: 'contoso',
    name: `service-${String(r + 1).padStart(2, '0')}`,
    prs: Array.from({ length: PRS_PER_REPO }, (_, p) => ({
      number: p + 1,
      title: `Change ${p + 1} in service ${r + 1}`,
      author: 'sofia-alvarez',
      headRef: `feature/change-${p + 1}`,
      createdAt: changedAt(r * PRS_PER_REPO + p - 1),
      updatedAt: changedAt(r * PRS_PER_REPO + p),
    })),
  }));
  return { ...base, name: 'user-scale', repos };
}

/** The fixture set of SC-F01-1: 50 open PRs in 10 repos of 5 orgs, each PR changed at its own time, the user in every org. */
function fixtureSet(): Scenario {
  const base = JSON.parse(JSON.stringify(loadScenario('default'))) as Scenario & { orgs: unknown[] };
  const orgs = Array.from({ length: 5 }, (_, i) => ({ login: `org-${i + 1}`, name: `Org ${i + 1}`, teams: [{ slug: 'all', name: 'All', description: 'Everyone', members: ['priya-raman', 'sofia-alvarez'] }] }));
  const repos = Array.from({ length: 10 }, (_, r) => ({
    org: `org-${(r % 5) + 1}`,
    name: `service-${String(r + 1).padStart(2, '0')}`,
    prs: Array.from({ length: 5 }, (_, p) => ({
      number: p + 1,
      title: `Change ${p + 1} in service ${r + 1}`,
      author: p % 2 === 0 ? 'priya-raman' : 'sofia-alvarez',
      headRef: `feature/change-${p + 1}`,
      createdAt: changedAt(r * 5 + p - 1),
      updatedAt: changedAt(r * 5 + p),
    })),
  }));
  return { ...base, name: 'fixture-set', orgs, repos } as Scenario;
}

const started = async (scenario: unknown): Promise<MockGithub> => createMockGithub({ scenario, logDestination: memoryDestination() });

/** Requests the mock saw since `from`, split the way GitHub counts them: search has its own allowance, everything else is core. */
const cost = (mock: MockGithub, from: number): { total: number; core: number; search: number } => {
  const seen = mock.requestLog.list().slice(from) as { path: string }[];
  const search = seen.filter((r) => /\/search\//.test(r.path)).length;
  return { total: seen.length, core: seen.length - search, search };
};

const INTERVAL_MS = DEFAULT_INTERVAL_MINUTES * 60_000;
const POLLS_PER_HOUR = 60 / DEFAULT_INTERVAL_MINUTES;
const HOURLY_ALLOWANCE = 5000;
const SEARCH_PER_MINUTE = 30;

/** Pollers still open, closed after the file: a poller over 500 PRs is costly to seed, so a describe builds one and shares it. */
const closers: (() => Promise<void>)[] = [];
afterAll(async () => {
  while (closers.length > 0) await closers.pop()?.();
});

/** The real poller over `scenario`: one source, one cycle per call. `now` is the app's clock, the mock keeps its own. */
async function poller(scenario: Scenario) {
  const mock = await started(scenario);
  const url = await mock.listen(0);
  const db: Db = openMemoryStorage();
  closers.push(async () => {
    await mock.close();
    db.close();
  });
  const state = { now: Date.parse('2026-03-02T10:00:00Z'), n: 0 };
  const ulid = (): never => `ULID${String(++state.n).padStart(8, '0')}` as never;
  const registry = createUnitOfWork(db);
  registerStorageRepositories(registry, { now: () => state.now, ulid, localDay: () => '2026-03-02' });
  const connectors = { list: () => [createGithubConnector({ logs: createLoggerFactory({ destination: memoryDestination() }) })] };
  const credentials = { tokenSource: () => ({ getToken: () => Promise.resolve(new Secret(TOKEN)) }) };
  const sources = createSqliteSourceStore({ db });
  const identities = createSqliteSourceIdentityStore({ db });
  const service = createSourcesService({ stores: { sources, identities }, unitOfWork: registry.forSection('sync'), connectors, platforms: [githubPlatform], credentials, ownerId: 'owner-1', now: () => state.now });
  const cache = createPrCache({ unitOfWork: registry.unitOfWork(), stores: { pullRequests: createSqlitePullRequestStore({ db, now: () => state.now }), involvement: createSqliteInvolvementStore({ db }) }, now: () => state.now });
  const cycle = createCycle({
    stores: { sources, identities, state: createSqliteSyncStateStore({ db }) }, unitOfWork: registry.unitOfWork(), cache, connectors, credentials,
    excluded: () => Promise.resolve(false), reservePercent: () => Promise.resolve(10), now: () => state.now, ulid,
  });
  const sourceId = (await service.add({ platform: 'github', edition: 'ghes', url })).source.id;
  const run = () => cycle.run(sourceId, { trigger: 'scheduled', signal: new AbortController().signal });
  /** Cycles until one finishes ok, past each reset the platform names: a first sync of a big source takes more than one window. */
  async function syncFully(): Promise<number> {
    for (let cycles = 1; cycles <= 4; cycles += 1) {
      const result = await run();
      if (result.state === 'ok') {
        // Steady state is measured in a fresh window: right after a big first sync the reserve may still be held.
        (mock.clock as unknown as { advance(ms: number): void }).advance(3_600_000 + 1000);
        state.now = Math.max(state.now + INTERVAL_MS, (mock.clock as unknown as { now(): number }).now() + 1000);
        return cycles;
      }
      expect(result).toMatchObject({ state: 'partial', reason: 'rate reserve reached' });
      const resumeAt = (result as { resumeAt: number }).resumeAt;
      (mock.clock as unknown as { advance(ms: number): void }).advance(3_600_000 + 1000);
      state.now = Math.max(state.now + INTERVAL_MS, resumeAt + 1000);
    }
    throw new Error('a full sync did not finish in four windows');
  }
  const steadyPoll = async (): Promise<ReturnType<typeof cost>> => {
    state.now += INTERVAL_MS;
    const from = mock.requestLog.list().length ?? 0;
    expect(await run()).toMatchObject({ state: 'ok' });
    return cost(mock, from);
  };
  return { run, syncFully, steadyPoll, mock };
}

describe('sync rate budget, GitHub, the real poller @AC-F00-6.2', () => {
  describe('at user scale, 500 PRs in 50 repos', () => {
    // One poller for the three: seeding 500 PRs and syncing them is the cost, and a steady poll changes nothing the next one reads.
    let p: Awaited<ReturnType<typeof poller>>;
    let firstSyncCycles = 0;
    beforeAll(async () => {
      p = await poller(userScale());
      firstSyncCycles = await p.syncFully();
    }, 120_000);

    it('a steady poll costs at most 100 requests', async () => {
      // About nine requests a PR: 500 PRs spend most of an hour's allowance, so the first sync may stop at the reserve and finish after the reset.
      expect(firstSyncCycles).toBeLessThanOrEqual(2);
      const poll = await p.steadyPoll();
      expect(poll.total).toBeLessThanOrEqual(MAX_REQUESTS_PER_CYCLE);
    });

    it('at the default interval the hourly spend stays within a quarter of the limit', async () => {
      const poll = await p.steadyPoll();
      expect(poll.total * POLLS_PER_HOUR).toBeLessThanOrEqual(HOURLY_ALLOWANCE * MAX_SHARE_OF_HOURLY_LIMIT);
    });

    it('a steady poll makes at most 30 search requests, GitHub\'s allowance for a minute @AC-F01-3.1', async () => {
      const poll = await p.steadyPoll();
      expect(poll.search).toBeLessThanOrEqual(SEARCH_PER_MINUTE);
      expect(poll.total).toBeLessThanOrEqual(MAX_REQUESTS_PER_CYCLE);
    });

    // Last: it leaves the fault on the mock.
    it('a page cap (partial pages) still fits the budget', async () => {
      p.mock.faults.add({ kind: 'partial-pages', perPage: 5 });
      const poll = await p.steadyPoll();
      expect(poll.total).toBeLessThanOrEqual(MAX_REQUESTS_PER_CYCLE);
      expect(poll.total * POLLS_PER_HOUR).toBeLessThanOrEqual(HOURLY_ALLOWANCE * MAX_SHARE_OF_HOURLY_LIMIT);
    });
  });

  it('a full sync of the fixture set, 50 PRs in 5 orgs, takes under 30 seconds and one cycle @SC-F01-1', async () => {
    const p = await poller(fixtureSet());
    const began = Date.now();
    expect(await p.syncFully()).toBe(1);
    expect(Date.now() - began).toBeLessThan(30_000);
  });

  it('a steady poll of the fixture set spends under 10% of the hourly allowance, and its searches fit the minute they run in @SC-F01-2', async () => {
    const p = await poller(fixtureSet());
    await p.syncFully();
    for (let i = 0; i < 3; i += 1) {
      const poll = await p.steadyPoll();
      expect(poll.core * POLLS_PER_HOUR).toBeLessThan(HOURLY_ALLOWANCE * 0.1);
      // One poll runs its searches in a burst: it must not need more than the minute's allowance, whatever else uses it.
      expect(poll.search).toBeLessThanOrEqual(SEARCH_PER_MINUTE);
    }
  });

  it('a rate-limited answer carries what a poller needs to wait: the reset time on the mock clock', async () => {
    const limited = await started(loadScenario('rate-limited'));
    const res = await limited.app.inject({ method: 'GET', url: '/repos/contoso/web-app/pulls', headers: { authorization: `Bearer ${TOKEN}` } });
    expect(res.statusCode).toBe(403);
    expect(res.headers['x-ratelimit-remaining']).toBe('0');
    const reset = Number(res.headers['x-ratelimit-reset']);
    const now = limited.clock.now() / 1000;
    expect(reset).toBeGreaterThan(now);
    expect(reset - now).toBeLessThanOrEqual(3600);
    await limited.close();
  });
});

describe('sync rate budget, Azure DevOps @AC-F00-6.2', () => {
  it('a throttle answers 429 with Retry-After and the X-RateLimit headers, so the poller backs off, not retries', async () => {
    const mock = await createMockAdo({ scenario: loadScenario('rate-limited'), logDestination: memoryDestination() });
    const res = await mock.app.inject({
      method: 'GET',
      url: '/contoso/_apis/projects?api-version=7.1',
      headers: { authorization: `Basic ${Buffer.from(':mock-ado-pat-tomas').toString('base64')}` },
    });
    expect(res.statusCode).toBe(429);
    expect(Number(res.headers['retry-after'])).toBe(60);
    expect(res.headers['x-ratelimit-remaining']).toBe('0');
    expect(Number(res.headers['x-ratelimit-reset'])).toBe(Math.floor(mock.clock.now() / 1000) + 60);
    await mock.close();
  });
});
