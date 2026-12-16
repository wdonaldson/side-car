import { Type } from '@sinclair/typebox';
import type { Extension, SettingDefinition } from '@prdash/contracts';
import { createRegistry } from '@prdash/core';
import { describe, expect, it } from 'vitest';
import { registerExtension } from '../domain/extension.js';
import { createSettingsRegistry } from '../domain/registry.js';

// ADR-0013: register() "also registers the extension's settings keys". The core registry knows nothing of settings, so
// the composition root registers through this one function: the extension and its keys go in together or not at all.

const key = (k: string, over: Partial<SettingDefinition> = {}): SettingDefinition => ({
  key: k, schema: Type.String(), default: 'https://api.github.com', minScope: 'org', globalOnly: false, combine: 'nearest', tab: 'Sources', since: '0.1.0', ...over,
});
const connector = (over: Partial<Extension> = {}): Extension => ({ id: 'github', contract: 'source-connector', contractVersion: '1.0.0', settings: [key('github.apiBase')], ...over });

function setup() {
  const settings = createSettingsRegistry();
  const registry = createRegistry<Extension>({ contract: 'source-connector', hostVersion: '1.0.0' });
  return { settings, registry };
}

describe('registering an extension registers its settings keys @AC-F00-2.1', () => {
  it('adds the extension and its keys, with their defaults and scopes', () => {
    const { settings, registry } = setup();
    registerExtension(registry, settings, connector({ settings: [key('github.apiBase'), key('github.pageSize', { schema: Type.Number(), default: 50, minScope: 'repo' })] }));
    expect(registry.get('github')?.id).toBe('github');
    expect(settings.get('github.apiBase')).toMatchObject({ default: 'https://api.github.com', minScope: 'org' });
    expect(settings.list().map((d) => d.key)).toEqual(['github.apiBase', 'github.pageSize']);
  });

  it('registers an extension with no keys', () => {
    const { settings, registry } = setup();
    registerExtension(registry, settings, connector({ settings: [] }));
    expect(settings.list()).toEqual([]);
    expect(registry.list()).toHaveLength(1);
  });

  it('refuses a key outside the extension\'s own namespace, so one extension cannot take another\'s key or a core key', () => {
    const { settings, registry } = setup();
    expect(() => registerExtension(registry, settings, connector({ settings: [key('sync.interval')] }))).toThrow(/"sync\.interval".*must start with "github\."/);
    expect(registry.list()).toEqual([]);
    expect(settings.list()).toEqual([]);
  });

  it('refuses a key already defined, a bad default, or a duplicate within the extension, and registers nothing', () => {
    const { settings, registry } = setup();
    settings.define(key('github.apiBase'));
    expect(() => registerExtension(registry, settings, connector())).toThrow(/already defined/);
    expect(registry.list()).toEqual([]);
    expect(() => registerExtension(registry, settings, connector({ settings: [key('github.bad', { default: 5 })] }))).toThrow(/default/);
    expect(() => registerExtension(registry, settings, connector({ settings: [key('github.a'), key('github.a')] }))).toThrow(/more than once/);
    expect(settings.list().map((d) => d.key)).toEqual(['github.apiBase']);
    expect(registry.list()).toEqual([]);
  });

  it('leaves the keys out when the registry refuses the extension (wrong contract, duplicate id, newer minor)', () => {
    const { settings, registry } = setup();
    expect(() => registerExtension(registry, settings, connector({ contract: 'review-engine' }))).toThrow(/cannot register/);
    expect(() => registerExtension(registry, settings, connector({ contractVersion: '1.5.0' }))).toThrow(/newer/);
    expect(settings.list()).toEqual([]);
    registerExtension(registry, settings, connector());
    expect(() => registerExtension(registry, settings, connector({ settings: [key('github.other')] }))).toThrow(/already registered/);
    expect(settings.list().map((d) => d.key)).toEqual(['github.apiBase']);
  });
});
