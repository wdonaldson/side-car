import { reviewEngineContract, type EngineUnderTest } from '@prdash/contracts/kits/review-engine';
import { settingKeysContract } from '@prdash/contracts/kits/settings-key';
import { sourceConnectorContract, type ConnectorUnderTest } from '@prdash/contracts/kits/source-connector';
import type { PrKey, ReviewEngine, SourceConnector } from '@prdash/contracts';
import { createMockAdo, type MockAdo } from '@prdash/mock-ado';
import { createMockGithub, type MockGithub } from '@prdash/mock-github';
import { loadScenario } from '@prdash/mock-shared';
import type { Registry, Registrable } from '@prdash/core';
import { afterEach, describe, expect, it } from 'vitest';
import { createRegistrations } from '../src/registrations.js';
import { createSettingsRegistry } from '../src/sections/settings/index.js';

/**
 * Every implementation in `server/src/registrations.ts` is held to its contract kit (ADR-0013, AC-F00-5.x, T048).
 * This file enumerates the registries and runs the kit that matches each registry's contract, so adding a line to
 * the registration file adds a suite here with no further step. Two ways to forget fail the build:
 *   - a registry whose contract has no kit below, and
 *   - a registered connector with no platform to run the kit against (`CONNECTOR_PLATFORMS`).
 * It runs for the wiring as shipped and again with `PRDASH_ENGINE=mock`, the wiring `npm run dev:mock` uses.
 */

type Kit = (id: string, ext: Registrable) => void;

/**
 * A connector needs a platform to talk to: a source, a PR and a file the kit can read and write. A registered connector
 * adds its entry here, usually a mock platform from `mocks/`, started fresh per test. Keyed by connector id.
 */
const CANARY = 'mock-token-canary-do-not-use-0000';
const mocks: { close(): Promise<void> }[] = [];
afterEach(async () => {
  while (mocks.length > 0) await mocks.pop()?.close();
});
const scenarioCopy = <T>(): T => JSON.parse(JSON.stringify(loadScenario('default'))) as T;

const CONNECTOR_PLATFORMS: Record<string, (connector: SourceConnector) => ConnectorUnderTest | Promise<ConnectorUnderTest>> = {
  // GitHub, against the mock's Enterprise Server layout (the registered connector uses each edition's own API address).
  github: async (connector) => {
    const scenario = scenarioCopy<{ tokens: unknown[] }>();
    scenario.tokens.push({ value: CANARY, login: 'priya-raman', scopes: ['repo', 'read:org'] });
    const mock: MockGithub = await createMockGithub({ scenario: scenario as never, logDestination: { write: () => undefined } });
    mocks.push(mock);
    const url = await mock.listen(0);
    const host = new URL(url).host;
    return {
      connector,
      src: { sourceId: 'gh-1', baseUrl: url, edition: 'ghes' },
      prKey: `gh:${host}/contoso/web-app#101` as PrKey,
      scope: `gh:${host}/contoso/web-app`,
      file: { repo: 'contoso/web-app', sha: 'main', path: [...(mock.world.repo('contoso', 'web-app')?.files.keys() ?? [])][0] ?? 'README.md' },
      writeCount: () => mock.writeLog.list().length,
      exhaustBudget: () => mock.faults.add({ kind: 'primary-rate-limit' }),
      canary: CANARY,
      unfinished: ['writes'],
    };
  },
  // Azure DevOps Services, against the mock's hosted flavour. (Azure DevOps Server is a separate task after v0.1.)
  ado: async (connector) => {
    const scenario = scenarioCopy<{ ado: { tokens: unknown[] } }>();
    scenario.ado.tokens.push({ value: CANARY, identity: 'tomas-berg' });
    const mock: MockAdo = await createMockAdo({ scenario: scenario as never, flavor: 'services', logDestination: { write: () => undefined } });
    mocks.push(mock);
    const url = await mock.listen(0);
    const host = `${new URL(url).host}/contoso`;
    return {
      connector,
      src: { sourceId: 'ado-1', baseUrl: `${url}/contoso`, edition: 'ado-services' },
      prKey: `ado:${host}/Billing Platform/billing-api!2001` as PrKey,
      scope: `ado:${host}/Billing Platform/billing-api`,
      file: { repo: 'Billing Platform/billing-api', sha: 'main', path: 'README.md' },
      writeCount: () => mock.writeLog.list().length,
      exhaustBudget: () => mock.faults.add({ kind: 'throttle' }),
      canary: CANARY,
      unfinished: ['writes'],
    };
  },
};

/** Engines need nothing more than the registered instance; add an entry only to give one a worktree or a real model name. */
const ENGINE_INPUTS: Record<string, () => EngineUnderTest['input']> = {};

const ran = new Set<string>();

const KITS: Record<string, Kit> = {
  'source-connector': (id, ext) => {
    const platform = CONNECTOR_PLATFORMS[id];
    if (platform === undefined) {
      it(`has a platform to run the contract kit against: ${id}`, () => {
        expect.fail(
          `Connector "${id}" is registered in server/src/registrations.ts but has no platform in CONNECTOR_PLATFORMS ` +
            '(server/test/registered-contracts.test.ts). Add one, usually from mocks/, so the SourceConnector kit can run against it.',
        );
      });
      return;
    }
    sourceConnectorContract(`registered connector ${id}`, async () => {
      ran.add(`source-connector:${id}`);
      return platform(ext as SourceConnector);
    });
  },
  'review-engine': (id, ext) => {
    reviewEngineContract(`registered engine ${id}`, () => {
      ran.add(`review-engine:${id}`);
      const input = ENGINE_INPUTS[id]?.();
      return input === undefined ? { engine: ext as ReviewEngine } : { engine: ext as ReviewEngine, input };
    });
  },
};

const wirings = [
  { name: 'as shipped', env: {} as Record<string, string | undefined>, expected: ['source-connector:github', 'source-connector:ado'] as string[] },
  { name: 'PRDASH_ENGINE=mock', env: { PRDASH_ENGINE: 'mock' }, expected: ['source-connector:github', 'source-connector:ado', 'review-engine:mock'] },
];

for (const wiring of wirings) {
  const { connectors, engines } = await createRegistrations(wiring.env);
  const registries = [connectors, engines] as Registry<Registrable>[];
  const found = registries.flatMap((r) => r.list().map((e) => `${r.contract}:${e.id}`));

  describe(`registered implementations, ${wiring.name}`, () => {
    it('lists the implementations it expects, so a registration is never silently skipped', () => {
      expect(found).toEqual(wiring.expected);
    });

    it('has a contract kit for every registry', () => {
      const missing = registries.map((r) => r.contract).filter((c) => KITS[c] === undefined);
      expect(missing, `No contract kit for: ${missing.join(', ')}. Wire one into KITS in server/test/registered-contracts.test.ts.`).toEqual([]);
    });

    for (const registry of registries) {
      for (const ext of registry.list()) {
        describe(`${registry.contract} "${ext.id}"`, () => {
          KITS[registry.contract]?.(ext.id, ext);
        });
      }
    }

    it('ran the kit for each of them', () => {
      for (const id of wiring.expected) expect(ran.has(id), `kit did not run for ${id}`).toBe(true);
    });

    it('holds both platform connectors to the whole kit: only the write part is left unfinished, until F05 @AC-F01-5.1', async () => {
      const platforms = Object.entries(CONNECTOR_PLATFORMS);
      expect(platforms.map(([id]) => id).sort()).toEqual(['ado', 'github']);
      for (const [id, platform] of platforms) {
        const connector = connectors.list().find((c) => c.id === id);
        expect(connector, `connector ${id} is registered`).toBeDefined();
        const under = await platform(connector as SourceConnector);
        // The read parts (identity, discovery, search, detail, ownership, teams) run the kit; a part named here is skipped.
        expect(under.unfinished ?? [], `the read parts of ${id} are all finished`).toEqual(['writes']);
        await Promise.all(mocks.splice(0).map((m) => m.close()));
      }
    });
  });
}

// The settings keys are the ninth extension point's data: every section's keys and every extension's, as `registrations.ts` ships
// them, held to the same kit. A section that adds a key with a bad shape or a default that breaks its schema fails here (@AC-F00-2.1).
const { settingKeys } = await createRegistrations({});
settingKeysContract('every key registered as shipped', () => ({ definitions: settingKeys.list(), registry: createSettingsRegistry }));
