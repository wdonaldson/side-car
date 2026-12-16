import type { SettingDefinition, SettingsRegistry } from '@prdash/contracts';
import { Value } from '@sinclair/typebox/value';

const KEY = /^[a-z][a-z0-9-]*\.[A-Za-z][A-Za-z0-9]*$/;

/** Every settings key is declared once, at start-up, with its schema, default and where it may be overridden. */
export function createSettingsRegistry(): SettingsRegistry {
  const defs = new Map<string, SettingDefinition>();
  return {
    define(def) {
      if (!KEY.test(def.key)) throw new Error(`Setting key "${def.key}" must be <section>.<name>, e.g. "sync.interval".`);
      if (defs.has(def.key)) throw new Error(`Setting "${def.key}" is already defined.`);
      if (def.globalOnly && def.minScope !== 'global') throw new Error(`Setting "${def.key}" is global-only, so its lowest scope must be "global", not "${def.minScope}".`);
      if (!Value.Check(def.schema, def.default)) {
        const first = [...Value.Errors(def.schema, def.default)][0];
        throw new Error(`Setting "${def.key}": the default does not match its schema (${first?.path ?? ''} ${first?.message ?? ''}).`.replace(/\s+\)/, ')'));
      }
      defs.set(def.key, def);
    },
    get: (key) => defs.get(key),
    list: () => [...defs.values()],
  };
}
