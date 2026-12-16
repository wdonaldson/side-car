import { loadScenario, scenarioNames } from '@prdash/mock-shared';
import { afterEach, describe, expect, it } from 'vitest';
import { start } from './helpers.js';

const open: { close(): Promise<void> }[] = [];
afterEach(async () => {
  while (open.length > 0) await open.pop()?.close();
});

describe('every scenario that ships', () => {
  it('is the six the issue asks for, and more', () => {
    expect(scenarioNames()).toEqual(expect.arrayContaining(['default', 'empty-org', 'large-queue', 'rate-limited', 'offline', 'token-expired']));
  });

  it.each(scenarioNames())('%s loads, and with git every PR head and base is a real branch tip', async (name) => {
    const { mock } = await start({ scenario: loadScenario(name), git: true });
    open.push(mock);
    expect(mock.world.name).toBe(name);
    for (const repo of mock.world.repos) {
      const tips = mock.git?.branches(repo.fullName);
      expect(tips?.size, repo.fullName).toBeGreaterThan(0);
      for (const pr of repo.prs) {
        expect(tips?.get(pr.headRef), `${repo.fullName}#${pr.number} head`).toBe(pr.headSha);
        expect(tips?.get(pr.baseRef), `${repo.fullName}#${pr.number} base`).toBe(pr.baseSha);
      }
    }
  }, 30_000); // builds real git repositories: a CI runner needs more than the 5 s default

  it('the large queue is large: over a hundred open PRs, so the queue has to page', async () => {
    const { mock } = await start({ scenario: loadScenario('large-queue') });
    const open = mock.world.repos.flatMap((r) => r.prs).filter((p) => p.state === 'open');
    expect(open.length).toBeGreaterThan(100);
  });
});
