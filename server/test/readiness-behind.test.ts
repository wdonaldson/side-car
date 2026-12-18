import type { PrKey, SourceRef, TokenSource } from '@prdash/contracts';
import { Secret, createLoggerFactory, memoryDestination } from '@prdash/core';
import { createMockGithub, type MockGithub } from '@prdash/mock-github';
import { loadScenario } from '@prdash/mock-shared';
import { afterEach, describe, expect, it } from 'vitest';
import { createGithubConnector } from '../src/sections/connectors/adapters/github/connector.js';
import { readinessOf } from '../src/sections/facts/domain/readiness.js';

// F05 T023: a branch that is behind its base, from the GitHub mock's BEHIND state through the connector to the checklist.

const open: MockGithub[] = [];
afterEach(async () => {
  while (open.length > 0) await open.pop()?.close();
});
const tokens: TokenSource = { getToken: () => Promise.resolve(new Secret('mock-token-priya')) };

async function start() {
  const mock = await createMockGithub({ scenario: loadScenario('readiness'), logDestination: memoryDestination() });
  open.push(mock);
  const url = await mock.listen(0);
  const src: SourceRef = { sourceId: 'gh-1', baseUrl: url, edition: 'github.com' };
  const { reads } = createGithubConnector({
    logs: createLoggerFactory({ destination: memoryDestination(), level: 'debug' }),
    endpoints: (base: string) => ({ rest: base, graphql: `${base}/graphql` }),
  }).create(src, tokens);
  const host = new URL(url).host;
  return async (repo: string, n: number) => {
    const detail = await reads.getPrDetail(`gh:${host}/contoso/${repo}#${n}` as PrKey);
    return { detail, readiness: readinessOf(detail) };
  };
}

describe('a branch that is behind its base (plan P3 case 24)', () => {
  it('behind and required to be up to date: the line is not met and the PR is not ready', async () => {
    const read = await start();
    const { detail, readiness } = await read('rd-behind', 1);
    expect(detail.mergeRules).toMatchObject({ state: 'read', upToDateRequired: true, behind: true });
    expect(readiness.lines.find((l) => l.id === 'upToDate')).toMatchObject({ state: 'not-met', gates: true });
    expect(readiness.state).toBe('not-ready');
    expect(readiness.blockers).toEqual(['upToDate']);
  });

  it('up to date and required to be: the line is met and the PR is ready', async () => {
    const read = await start();
    const { detail, readiness } = await read('rd-behind', 2);
    expect(detail.mergeRules).toMatchObject({ upToDateRequired: true, behind: false });
    expect(readiness.lines.find((l) => l.id === 'upToDate')?.state).toBe('met');
    expect(readiness.state).toBe('ready');
  });

  it('GitHub says blocked, not behind, when another requirement fails: whether it is behind is not known, and the failing check is what blocks', async () => {
    const read = await start();
    const { detail, readiness } = await read('rd-behind', 3);
    expect(detail.mergeRules).not.toHaveProperty('behind');
    expect(readiness.lines.find((l) => l.id === 'upToDate')).toMatchObject({ state: 'unknown', cause: 'not-provided' });
    expect(readiness.blockers).toEqual(['checks']);
    expect(readiness.state).toBe('not-ready');
  });

  it('protection hidden from the token: BEHIND from GitHub itself says the branch must be up to date', async () => {
    const read = await start();
    const { detail, readiness } = await read('rd-behind-hidden', 1);
    expect(detail.mergeRules).toMatchObject({ upToDateRequired: true, behind: true });
    expect(readiness.lines.find((l) => l.id === 'upToDate')?.state).toBe('not-met');
    expect(readiness.state).toBe('not-ready');
  });

  it('behind with nothing requiring an up to date branch: GitHub says clean, there is no line, and the PR is ready', async () => {
    const read = await start();
    const { detail, readiness } = await read('rd-behind-lax', 1);
    expect(detail.mergeRules).toMatchObject({ state: 'read', upToDateRequired: false });
    expect(detail.mergeRules).not.toHaveProperty('behind');
    expect(readiness.lines.some((l) => l.id === 'upToDate')).toBe(false);
    expect(readiness.state).toBe('ready');
  });
});
