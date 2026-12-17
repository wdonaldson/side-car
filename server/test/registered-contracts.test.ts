import { reviewEngineContract, type EngineUnderTest } from '@prdash/contracts/kits/review-engine';
import { settingKeysContract } from '@prdash/contracts/kits/settings-key';
import { sourceConnectorContract, type ConnectorUnderTest } from '@prdash/contracts/kits/source-connector';
import type { ReviewEngine, SourceConnector } from '@prdash/contracts';
import type { Registry, Registrable } from '@prdash/core';
import { describe, expect, it } from 'vitest';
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
const CONNECTOR_PLATFORMS: Record<string, (connector: SourceConnector) => ConnectorUnderTest | Promise<ConnectorUnderTest>> = {};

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
  { name: 'as shipped', env: {} as Record<string, string | undefined>, expected: [] as string[] },
  { name: 'PRDASH_ENGINE=mock', env: { PRDASH_ENGINE: 'mock' }, expected: ['review-engine:mock'] },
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
  });
}

// The settings keys are the ninth extension point's data: every section's keys and every extension's, as `registrations.ts` ships
// them, held to the same kit. A section that adds a key with a bad shape or a default that breaks its schema fails here (@AC-F00-2.1).
const { settingKeys } = await createRegistrations({});
settingKeysContract('every key registered as shipped', () => ({ definitions: settingKeys.list(), registry: createSettingsRegistry }));
