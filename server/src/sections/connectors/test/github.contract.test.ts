import { sourceConnectorContract, type ConnectorUnderTest } from '@prdash/contracts/kits/source-connector';
import { createMockGithub, type MockGithub } from '@prdash/mock-github';
import { loadScenario } from '@prdash/mock-shared';
import type { PrKey } from '@prdash/contracts';
import { afterEach } from 'vitest';
import { createGithubConnector } from '../adapters/github/connector.js';

// F01 T008: the GitHub connector against the contract kit (ADR-0013), for the github.com layout and the Enterprise Server
// layout of the mock GitHub. The parts that come with T010 (PR detail, change hints, involvement), T012 (ownership) and
// F05 (writes) are declared unfinished until they land; the kit skips them by name.

const open: MockGithub[] = [];
afterEach(async () => {
  while (open.length > 0) await open.pop()?.close();
});

const CANARY = 'mock-token-canary-do-not-use-0000';
const UNFINISHED = ['detail', 'changes', 'involvement', 'ownership', 'writes'] as const;

for (const layout of ['github.com', 'ghes'] as const) {
  sourceConnectorContract(`GitHub connector, ${layout} layout`, async (): Promise<ConnectorUnderTest> => {
    const scenario = JSON.parse(JSON.stringify(loadScenario('default'))) as { tokens: unknown[] };
    // The kit hands the connector this clearly fake token, so the mock must know it.
    scenario.tokens.push({ value: CANARY, login: 'priya-raman', scopes: ['repo', 'read:org'] });
    const mock = await createMockGithub({ scenario, logDestination: { write: () => undefined } });
    open.push(mock);
    const url = await mock.listen(0);
    const host = new URL(url).host;
    const connector = createGithubConnector(
      layout === 'github.com' ? { endpoints: (base: string) => ({ rest: base, graphql: `${base}/graphql` }) } : {},
    );
    return {
      connector,
      src: { sourceId: 'gh-1', baseUrl: url, edition: layout },
      prKey: `gh:${host}/contoso/web-app#101` as PrKey,
      scope: `gh:${host}/contoso/web-app`,
      file: { repo: 'contoso/web-app', sha: 'main', path: [...(mock.world.repo('contoso', 'web-app')?.files.keys() ?? [])][0] ?? 'README.md' },
      writeCount: () => mock.writeLog.list().length,
      exhaustBudget: () => mock.faults.add({ kind: 'primary-rate-limit' }),
      canary: CANARY,
      unfinished: UNFINISHED,
    };
  });
}
