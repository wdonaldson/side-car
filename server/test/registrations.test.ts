import { describe, expect, it } from 'vitest';
import { createCriteriaEngine } from '../src/sections/criteria/index.js';
import { connectors, createFactProviders, createRegistrations, engines, settingKeys } from '../src/registrations.js';

describe('registrations', () => {
  it('exports one registry per wired contract: the built-in connectors always, the mock engine only when asked for', () => {
    expect(connectors.contract).toBe('source-connector');
    expect(engines.contract).toBe('review-engine');
    expect(connectors.list().map((c) => c.id)).toEqual(['github', 'ado']);
    expect(engines.list()).toEqual([]);
  });

  it('registers the mock engine only when PRDASH_ENGINE=mock', async () => {
    const none = await createRegistrations({});
    expect(none.engines.list()).toEqual([]);

    const mock = await createRegistrations({ PRDASH_ENGINE: 'mock' });
    expect(mock.engines.list().map((e) => e.id)).toEqual(['mock']);
    expect(mock.connectors.list().map((c) => c.id)).toEqual(['github', 'ado']);
  });

  it('refuses an unknown PRDASH_ENGINE rather than silently running with none', async () => {
    await expect(createRegistrations({ PRDASH_ENGINE: 'moc' })).rejects.toThrow(/PRDASH_ENGINE/);
  });

  it('does not touch the process environment', async () => {
    const before = process.env['PRDASH_ENGINE'];
    await createRegistrations({ PRDASH_ENGINE: 'mock' });
    expect(process.env['PRDASH_ENGINE']).toBe(before);
  });

  it('wires the settings keys: the time model\'s are there, and an extension\'s join them', async () => {
    expect(settingKeys.list().map((d) => d.key)).toEqual(expect.arrayContaining(['time.activeHours', 'time.timeZone', 'time.businessHours', 'time.holidays']));
    expect(settingKeys.list().map((d) => d.key)).toEqual(expect.arrayContaining(['sync.intervalMinutes', 'sync.excluded', 'sync.rateReservePercent', 'sync.eventRetentionDays', 'sync.fullRefreshEvery']));
    const { settingKeys: keys } = await createRegistrations({ PRDASH_ENGINE: 'mock' });
    expect(keys.list().map((d) => d.key)).toEqual(settingKeys.list().map((d) => d.key)); // the mock engine adds none
  });
});

describe('createFactProviders', () => {
  it('lists the built-in fact providers, once each, and the criteria engine takes them all', () => {
    const providers = createFactProviders({ prs: { get: () => Promise.resolve(undefined) }, blobReader: () => undefined, belowReserve: () => false, criteria: () => Promise.resolve([]) });
    // Every provider registers itself from its own file (ADR-0025), so the list is checked as a set: these are there, each once, in any order.
    const ids = providers.map((p) => p.id);
    expect(ids).toEqual(expect.arrayContaining(['facts.pr', 'facts.provenance', 'facts.risk', 'facts.files', 'facts.content', 'facts.readiness']));
    expect(new Set(ids).size).toBe(ids.length);
    const engine = createCriteriaEngine({ providers });
    for (const id of ['platform', 'repo', 'headBranch', 'labels', 'author.login', 'author.accountKind', 'assignees', 'commits.trailers', 'author.type', 'author.agentName', 'author.agentRule', 'author.accountableHuman', 'risk.tier', 'risk.ruleMatched', 'risk.matchedPath', 'files', 'file.path', 'file.kind', 'content.flags', 'content.newDependencies', 'content.newInstallScripts', 'content.ciConfigChanged', 'readiness.ready', 'readiness.conflict', 'checks.required', 'approvals.required']) expect(engine.unavailable().has(id), id).toBe(false);
  });
});
