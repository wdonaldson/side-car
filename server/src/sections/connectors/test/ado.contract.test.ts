import { sourceConnectorContract, type ConnectorUnderTest } from '@prdash/contracts/kits/source-connector';
import { createMockAdo, type MockAdo } from '@prdash/mock-ado';
import { loadScenario } from '@prdash/mock-shared';
import type { PrKey } from '@prdash/contracts';
import { afterEach } from 'vitest';
import { createAdoConnector } from '../adapters/ado/connector.js';

// F01 T009: the Azure DevOps connector against the contract kit (ADR-0013), for the hosted service and the Server flavour of
// the mock. PR reads, change hints, involvement and ownership (the PR reads task) and writes (F05) are declared unfinished
// until they land; the kit skips them by name.

const open: MockAdo[] = [];
afterEach(async () => {
  while (open.length > 0) await open.pop()?.close();
});

const CANARY = 'mock-token-canary-do-not-use-0000';
const UNFINISHED = ['detail', 'changes', 'involvement', 'ownership', 'writes'] as const;

for (const flavor of ['services', 'server'] as const) {
  sourceConnectorContract(`Azure DevOps connector, ${flavor} flavour`, async (): Promise<ConnectorUnderTest> => {
    const scenario = JSON.parse(JSON.stringify(loadScenario('default'))) as { ado: { tokens: unknown[] } };
    // The kit hands the connector this clearly fake token, so the mock must know it.
    scenario.ado.tokens.push({ value: CANARY, identity: 'tomas-berg' });
    const mock = await createMockAdo({ scenario, flavor, logDestination: { write: () => undefined } });
    open.push(mock);
    const url = await mock.listen(0);
    const baseUrl = `${url}/contoso`;
    const host = `${new URL(url).host}/contoso`;
    return {
      connector: createAdoConnector(),
      src: { sourceId: 'ado-1', baseUrl, edition: flavor === 'services' ? 'ado-services' : 'ado-server' },
      prKey: `ado:${host}/Billing Platform/billing-api!2001` as PrKey,
      scope: `ado:${host}/Billing Platform/billing-api`,
      file: { repo: 'Billing Platform/billing-api', sha: 'main', path: 'README.md' },
      writeCount: () => mock.writeLog.list().length,
      exhaustBudget: () => mock.faults.add({ kind: 'throttle' }),
      canary: CANARY,
      unfinished: UNFINISHED,
    };
  });
}
