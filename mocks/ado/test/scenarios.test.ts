import { loadScenario, scenarioNames } from '@prdash/mock-shared';
import { afterEach, describe, expect, it } from 'vitest';
import { start } from './helpers.js';

const open: { close(): Promise<void> }[] = [];
afterEach(async () => {
  while (open.length > 0) await open.pop()?.close();
});

describe('every scenario that ships', () => {
  it.each(scenarioNames())('%s loads, and with git every PR source and target is a real branch tip', async (name) => {
    const { mock } = await start({ scenario: loadScenario(name), git: true });
    open.push(mock);
    expect(mock.world.name).toBe(name);
    for (const project of mock.world.projects) {
      for (const repo of project.repos) {
        const tips = mock.git?.branches(`${project.name}/${repo.name}`);
        expect(tips?.size, repo.name).toBeGreaterThan(0);
        for (const pr of repo.prs) {
          const last = pr.iterations.at(-1);
          const source = pr.sourceRefName.replace('refs/heads/', '');
          const target = pr.targetRefName.replace('refs/heads/', '');
          expect(tips?.get(source), `${repo.name} PR ${pr.id} source`).toBe(last?.sourceCommit);
          expect(tips?.get(target), `${repo.name} PR ${pr.id} target`).toBe(last?.targetCommit);
        }
      }
    }
  }, 30_000); // builds real git repositories: a CI runner needs more than the 5 s default

  it('the large queue is large: over a hundred active PRs', async () => {
    const { mock } = await start({ scenario: loadScenario('large-queue') });
    const active = mock.world.allPrs().filter((x) => x.pr.status === 'active');
    expect(active.length).toBeGreaterThan(100);
  });
});
