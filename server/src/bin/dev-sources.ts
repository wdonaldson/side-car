import { Secret, createLoggerFactory } from '@prdash/core';
import { LOOPBACK_HOST } from '@prdash/shared';
import { createMockAdo, type MockAdo } from '@prdash/mock-ado';
import { readScenarioFile } from '@prdash/mock-engine';
import { createMockGithub, type MockGithub } from '@prdash/mock-github';
import { createAdoConnector, createGithubConnector } from '../sections/connectors/index.js';
import { createSqliteSourceIdentityStore, createSqliteSourceStore, createUnitOfWork, openMemoryStorage, registerStorageRepositories } from '../sections/storage/index.js';
import { adoPlatform, createSourcesService, githubPlatform, type SourcesService } from '../sections/sync/index.js';

/**
 * The Sources service for the development server and the e2e run: an in-memory database, the real GitHub and Azure DevOps
 * connectors, and the mock platforms (ADR-0022), which are started here unless `npm run dev:mock` already did and handed over
 * their URLs. Credentials are the mock platforms' fake tokens, chosen by platform; no real token is ever read or accepted. The
 * real service gets a credentials section instead (F12).
 */
export interface DevSources {
  service: SourcesService;
  /** Where the mock platforms are, for the add flow: type these. */
  urls: { github: string; ado: string };
  close(): Promise<void>;
}

const MOCK_GITHUB_TOKEN = 'mock-token-priya';
const MOCK_ADO_TOKEN = 'mock-ado-pat-tomas';

async function listen(mock: { listen(o: { host: typeof LOOPBACK_HOST; port: number }): Promise<string> }, port: number): Promise<string> {
  try {
    return await mock.listen({ host: LOOPBACK_HOST, port });
  } catch {
    return mock.listen({ host: LOOPBACK_HOST, port: 0 }); // the port was taken: any free one
  }
}

export async function createDevSources(env: NodeJS.ProcessEnv, appPort: number): Promise<DevSources> {
  const started: { close(): Promise<void> }[] = [];
  let github = env['PRDASH_MOCK_GITHUB_URL'];
  let ado = env['PRDASH_MOCK_ADO_URL'];
  if (github === undefined || ado === undefined) {
    const scenario = readScenarioFile();
    if (github === undefined) {
      const mock: MockGithub = await createMockGithub({ scenario });
      started.push(mock);
      github = await listen(mock, appPort + 1);
    }
    if (ado === undefined) {
      const mock: MockAdo = await createMockAdo({ scenario });
      started.push(mock);
      ado = await listen(mock, appPort + 2);
    }
  }

  const db = openMemoryStorage();
  const registry = createUnitOfWork(db);
  registerStorageRepositories(registry, { now: Date.now, ulid: () => `DEV${Date.now().toString(36)}${Math.random().toString(36).slice(2, 8)}` as never, localDay: () => new Date().toISOString().slice(0, 10) });
  const logs = createLoggerFactory({ destination: { write: () => undefined } });
  const service = createSourcesService({
    stores: { sources: createSqliteSourceStore({ db }), identities: createSqliteSourceIdentityStore({ db }) },
    unitOfWork: registry.forSection('sync'),
    connectors: { list: () => [createGithubConnector({ logs }), createAdoConnector({ logs })] },
    platforms: [githubPlatform, adoPlatform],
    credentials: { tokenSource: (src) => ({ getToken: () => Promise.resolve(new Secret(src.sourceId.startsWith('ado:') ? MOCK_ADO_TOKEN : MOCK_GITHUB_TOKEN)) }) },
    ownerId: 'dev-owner',
    now: Date.now,
  });
  return {
    service,
    urls: { github, ado: `${ado}/${adoOrgOf()}` },
    close: async () => {
      await Promise.all(started.map((s) => s.close()));
      db.close();
    },
  };
}

/** The organisation the mock Azure DevOps serves: the scenario's, which is `contoso` in every shipped scenario. */
const adoOrgOf = (): string => {
  const scenario = readScenarioFile() as { ado?: { org?: string } };
  return scenario.ado?.org ?? 'contoso';
};
