import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import * as barrel from '../src/index.js';

describe('contract test kits', () => {
  it('are reachable by subpath, for tests in other packages', async () => {
    const connector = await import('@prdash/contracts/kits/source-connector');
    const engine = await import('@prdash/contracts/kits/review-engine');
    expect(typeof connector.sourceConnectorContract).toBe('function');
    expect(typeof engine.reviewEngineContract).toBe('function');
    expect(typeof (await import('@prdash/contracts/kits/ranking-and-focus')).rankingSignalContract).toBe('function');
    expect(typeof (await import('@prdash/contracts/kits/ranking-and-focus')).focusReasonContract).toBe('function');
    expect(typeof (await import('@prdash/contracts/kits/notification-channel')).notificationChannelContract).toBe('function');
    expect(typeof (await import('@prdash/contracts/kits/settings-key')).settingKeysContract).toBe('function');
    expect(typeof (await import('@prdash/contracts/kits/theme-pack')).themePackContract).toBe('function');
    const criteria = await import('@prdash/contracts/kits/criteria');
    for (const kit of [criteria.factProviderContract, criteria.criteriaOperatorContract, criteria.systemAlertSourceContract, criteria.criterionKindsContract]) expect(typeof kit).toBe('function');
  });

  it('stay out of the barrel, so production code never pulls in vitest', () => {
    expect(Object.keys(barrel).filter((k) => /Contract$/.test(k) && typeof (barrel as Record<string, unknown>)[k] === 'function')).toEqual([]);
    expect(readFileSync(new URL('../src/index.ts', import.meta.url), 'utf8')).not.toMatch(/kit/);
  });
});
