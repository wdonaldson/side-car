import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { Secret, createLoggerFactory, memoryDestination } from '@prdash/core';
import { createMockGithub } from '@prdash/mock-github';
import { loadScenario } from '@prdash/mock-shared';
import { describe, expect, it } from 'vitest';
import { createConnectorLogs, createRegistrations } from '../src/registrations.js';
import { repo } from '../src/sections/service/test/pm2-helpers.js';

// F01 T046 (#417): the registered connectors log under `prdash:connectors:*` once a bin gives them a destination, and what they say
// never holds a token (FR-010). The registry is built when the registration module loads, before a bin has opened its log files,
// so the destination is attached afterwards.

const CANARY = 'mock-token-canary-do-not-use-0000';

async function discoverOnMock(connectors: Awaited<ReturnType<typeof createRegistrations>>['connectors']): Promise<void> {
  const scenario = JSON.parse(JSON.stringify(loadScenario('default'))) as { tokens: unknown[] };
  scenario.tokens.push({ value: CANARY, login: 'priya-raman', scopes: ['repo', 'read:org'] });
  const mock = await createMockGithub({ scenario: scenario as never, logDestination: memoryDestination() });
  try {
    const url = await mock.listen(0);
    const github = connectors.list().find((c) => c.id === 'github');
    const src = { sourceId: 'gh-1', baseUrl: url, edition: 'ghes' as const };
    const { reads } = (github as NonNullable<typeof github>).create(src, { getToken: () => Promise.resolve(new Secret(CANARY)) });
    // A scope the token cannot read makes the connector say so (`github.search.skipped`-style lines), whatever the mock holds.
    for await (const _ of reads.discover(src)) void _;
    for await (const _ of reads.changeSource(src, [`gh:${new URL(url).host}/contoso/web-app`]).poll(new AbortController().signal)) void _;
  } finally {
    await mock.close();
  }
}

describe('the registered connectors log', () => {
  it('say nothing, and do not fail, until a destination is attached', async () => {
    const logs = createConnectorLogs();
    const { connectors } = await createRegistrations({}, logs.factory);
    await expect(discoverOnMock(connectors)).resolves.toBeUndefined();
  });

  it('write to every destination attached, under prdash:connectors:, with no token in the line', async () => {
    const logs = createConnectorLogs();
    const { connectors } = await createRegistrations({}, logs.factory);
    const a = memoryDestination();
    const b = memoryDestination();
    logs.attach(createLoggerFactory({ destination: a, level: 'debug' }), createLoggerFactory({ destination: b, level: 'debug' }));
    await discoverOnMock(connectors);
    for (const dest of [a, b]) {
      const text = dest.text();
      expect(text).toContain('prdash:connectors:github');
      expect(text).toContain('github.request');
      expect(text).not.toContain(CANARY);
    }
  });

  it('are given a destination by every bin that runs them', () => {
    // The bins read the registered connectors, so each opens its log files and attaches them; the two foreground factories both do.
    const bin = (name: string): string => readFileSync(join(repo, 'server/src/bin', name), 'utf8');
    for (const file of ['service.ts', 'worker.ts', 'foreground.ts']) expect(bin(file), file).toMatch(/connectorLogs\.attach\(/);
    expect(bin('foreground.ts')).toMatch(/connectorLogs\.attach\([^)]*serviceLogs\.factory[^)]*workerLogs\.factory|connectorLogs\.attach\([^)]*workerLogs\.factory[^)]*serviceLogs\.factory/);
  });
});
