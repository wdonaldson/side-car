import type { Extension, SettingsRegistry } from '@prdash/contracts';
import type { Registry } from '@prdash/core';
import { createSettingsRegistry } from './registry.js';

/**
 * Registers an extension and the settings keys it contributes (ADR-0013), all or nothing. The core registry knows nothing
 * of settings, so every registration in `server/src/registrations.ts` goes through here.
 *
 * Each key must start with the extension's id and a dot (`github.apiBase`): an extension cannot take a core key or
 * another extension's. Keys are checked before anything is registered; if the registry then refuses the extension, no
 * key has been added; if a key is refused, the extension is not registered.
 */
export function registerExtension<T extends Extension>(registry: Registry<T>, settings: SettingsRegistry, ext: T): void {
  const defs = ext.settings ?? [];
  const seen = new Set<string>();
  for (const def of defs) {
    if (!def.key.startsWith(`${ext.id}.`)) {
      throw new Error(`Setting "${def.key}" from ${ext.contract} "${ext.id}" must start with "${ext.id}." so extensions cannot take each other's keys.`);
    }
    if (seen.has(def.key)) throw new Error(`Setting "${def.key}" is listed more than once by "${ext.id}".`);
    seen.add(def.key);
    if (settings.get(def.key) !== undefined) throw new Error(`Setting "${def.key}" is already defined, so "${ext.id}" cannot add it.`);
  }
  // Key shapes and defaults are checked by `define`; try them on an empty registry so a bad one leaves nothing behind.
  const probe = createSettingsRegistry();
  for (const def of defs) probe.define(def);
  registry.register(ext);
  for (const def of defs) settings.define(def);
}
