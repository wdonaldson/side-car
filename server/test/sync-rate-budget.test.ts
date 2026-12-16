import { memoryDestination } from '@prdash/core';
import { createMockAdo } from '@prdash/mock-ado';
import { createMockGithub, type MockGithub, type Scenario } from '@prdash/mock-github';
import { loadScenario } from '@prdash/mock-shared';
import { describe, expect, it } from 'vitest';

// The sync rate budget (AC-F00-6.2, docs/architecture/quality-attributes.md): at the user-scale (500 open PRs in 50
// repos) one poll cycle costs at most 100 requests, and at the default 5-minute interval the app spends at most a
// quarter of the platform's hourly allowance, leaving the rest for the user's own tools and for review actions.
// The sync section (F01) does not exist yet, so this holds the budget the way the mocks let us: it plays the cheapest
// honest poll (one paged list of open PRs per repo) against the GitHub mock and reads the cost from the mock's own
// `x-ratelimit-*` headers, the numbers a real client sees. When F01 lands, its poller replaces `pollOnce`, and
// `e2e/sync` keeps the same numbers.

const REPOS = 50;
const PRS_PER_REPO = 10;
const MAX_REQUESTS_PER_CYCLE = 100;
const DEFAULT_INTERVAL_MINUTES = 5;
const MAX_SHARE_OF_HOURLY_LIMIT = 0.25;
const TOKEN = 'mock-token-priya';

const at = (day: number, minute: number): string => `2026-02-${String(day).padStart(2, '0')}T09:${String(minute).padStart(2, '0')}:00Z`;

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
      createdAt: at(1 + (p % 20), 10),
      updatedAt: at(1 + (p % 20), 40),
    })),
  }));
  return { ...base, name: 'user-scale', repos };
}

interface Poll {
  requests: number;
  prs: number;
  /** The headers of the last response: what a budget-aware client reads. */
  last: { limit: number; remaining: number; used: number; reset: number };
}

/** One poll cycle: list the open PRs of every repo, 100 to a page, following `Link: rel="next"`. */
async function pollOnce(mock: MockGithub, repos: readonly { org: string; name: string }[]): Promise<Poll> {
  let requests = 0;
  let prs = 0;
  let last: Poll['last'] = { limit: 0, remaining: 0, used: 0, reset: 0 };
  for (const repo of repos) {
    let url: string | undefined = `/repos/${repo.org}/${repo.name}/pulls?state=open&per_page=100`;
    while (url !== undefined) {
      const res = await mock.app.inject({ method: 'GET', url, headers: { authorization: `Bearer ${TOKEN}` } });
      requests += 1;
      expect(res.statusCode).toBe(200);
      const h = res.headers;
      last = { limit: Number(h['x-ratelimit-limit']), remaining: Number(h['x-ratelimit-remaining']), used: Number(h['x-ratelimit-used']), reset: Number(h['x-ratelimit-reset']) };
      prs += (res.json() as unknown[]).length;
      const next = /<[^>]*?(\/repos[^>]*)>;\s*rel="next"/.exec(String(h['link'] ?? ''));
      url = next?.[1];
    }
  }
  return { requests, prs, last };
}

const started = async (scenario: unknown): Promise<MockGithub> => createMockGithub({ scenario, logDestination: memoryDestination() });

describe('sync rate budget, GitHub @AC-F00-6.2', () => {
  it('one poll cycle over 500 PRs in 50 repos costs at most 100 requests, as the mock counts them', async () => {
    const scenario = userScale();
    const mock = await started(scenario);
    const poll = await pollOnce(mock, scenario.repos);
    expect(poll.prs).toBe(REPOS * PRS_PER_REPO);
    expect(poll.requests).toBeLessThanOrEqual(MAX_REQUESTS_PER_CYCLE);
    // The headers agree with what we sent, so a client can budget from them alone.
    expect(poll.last.used).toBe(poll.requests);
    expect(poll.last.remaining).toBe(poll.last.limit - poll.requests);
    await mock.close();
  });

  it('at the default interval the hourly spend stays within a quarter of the limit', async () => {
    const scenario = userScale();
    const mock = await started(scenario);
    const poll = await pollOnce(mock, scenario.repos);
    const cyclesPerHour = 60 / DEFAULT_INTERVAL_MINUTES;
    const perHour = poll.requests * cyclesPerHour;
    expect(perHour).toBeLessThanOrEqual(poll.last.limit * MAX_SHARE_OF_HOURLY_LIMIT);
    await mock.close();
  });

  it('a page cap (partial pages) costs twice the requests and still fits the budget', async () => {
    const scenario = userScale();
    const mock = await started(scenario);
    mock.faults.add({ kind: 'partial-pages', perPage: 5 });
    const poll = await pollOnce(mock, scenario.repos);
    expect(poll.prs).toBe(REPOS * PRS_PER_REPO);
    expect(poll.requests).toBe(REPOS * (PRS_PER_REPO / 5));
    // Half-size pages double the cycle cost to the 100-request ceiling: still a quarter of the hourly limit at the default interval.
    expect(poll.requests * (60 / DEFAULT_INTERVAL_MINUTES)).toBeLessThanOrEqual(poll.last.limit * MAX_SHARE_OF_HOURLY_LIMIT);
    await mock.close();
  });

  it('a rate-limited answer carries what a poller needs to wait: the reset time on the mock clock', async () => {
    const mock = await started(loadScenario('rate-limited'));
    const res = await mock.app.inject({ method: 'GET', url: '/repos/contoso/web-app/pulls', headers: { authorization: `Bearer ${TOKEN}` } });
    expect(res.statusCode).toBe(403);
    expect(res.headers['x-ratelimit-remaining']).toBe('0');
    const reset = Number(res.headers['x-ratelimit-reset']);
    const now = mock.clock.now() / 1000;
    expect(reset).toBeGreaterThan(now);
    expect(reset - now).toBeLessThanOrEqual(3600);
    await mock.close();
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
