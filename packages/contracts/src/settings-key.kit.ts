// Contract test kit for the settings-key extension point (ADR-0013, ADR-0006): the keys an extension or a section contributes.
// Run it against every section's keys and every extension's. It imports vitest, so only test files import it: reachable as
// `@prdash/contracts/kits/settings-key`, never from the barrel.

import { Value } from '@sinclair/typebox/value';
import { describe, expect, it } from 'vitest';
import { expectNoProblems } from './kit-support.js';
import { settingDefinitionProblems } from './extension-shapes.kit.js';
import type { SettingDefinition, SettingsRegistry } from './settings.js';

export interface SettingKeysUnderTest {
  /** The definitions to hold to the contract. */
  definitions: readonly SettingDefinition[];
  /** A fresh, empty registry, the one `registerExtension` and `registrations.ts` use. */
  registry: () => SettingsRegistry;
}

export function settingKeysContract(name: string, factory: () => SettingKeysUnderTest | Promise<SettingKeysUnderTest>): void {
  describe(`Setting keys contract: ${name}`, () => {
    it('lists at least one key, each once', async () => {
      const { definitions } = await factory();
      expect(definitions.length).toBeGreaterThan(0);
      const keys = definitions.map((d) => d.key);
      expect(keys.filter((k, i) => keys.indexOf(k) !== i)).toEqual([]);
    });

    it('gives every key a shape, scope, combine rule, tab and version', async () => {
      const { definitions } = await factory();
      for (const d of definitions) expectNoProblems(settingDefinitionProblems(d).map((p) => `${d.key}: ${p}`));
    });

    it('has a default that satisfies its own schema', async () => {
      const { definitions } = await factory();
      for (const d of definitions) expect(Value.Check(d.schema, d.default), `${d.key}: the default does not satisfy the schema`).toBe(true);
    });

    it('defines into a registry and reads back, and refuses a duplicate or a default that breaks the schema', async () => {
      const { definitions, registry } = await factory();
      const r = registry();
      for (const d of definitions) r.define(d);
      expect(r.list().map((d) => d.key).sort()).toEqual(definitions.map((d) => d.key).sort());
      for (const d of definitions) expect(r.get(d.key)).toEqual(d);
      const first = definitions[0];
      if (first === undefined) return;
      expect(() => r.define(first), 'a duplicate key must throw').toThrow();
      expect(() => registry().define({ ...first, key: `${first.key}Bad`, default: Symbol('not valid') as never }), 'an invalid default must throw').toThrow();
    });
  });
}
