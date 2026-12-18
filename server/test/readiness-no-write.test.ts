import { afterEach, describe, expect, it } from 'vitest';
import { closeRigs, readinessRig } from './support/readiness-rig.js';

// F05 T014 (@AC-F05-1.1, FR-014; SC-F05-1 in part): v0.1 has no write path. The real service syncs both mocks with the readiness scenario, and the queue is
// read the way the screen reads it (every view, the search, the settings, each PR of the list), and the mocks' own logs are looked at afterwards:
// no write was received by either, every request was a read, and a GraphQL request was a query and never a mutation. Opening a PR on its own
// platform is a link the browser follows, so it sends the mocks nothing at all (the column's own e2e proves that no request leaves the page).

afterEach(closeRigs);

describe('the M1 flows write nothing to either platform', () => {
  it('@AC-F05-1.1 a sync and every read of the queue leave no write in either mock\'s logs', async () => {
    const r = await readinessRig();
    const first = await r.api.queue({ view: 'all', limit: '500' });
    expect(first.items.length).toBeGreaterThan(30);
    for (const view of first.views) await r.api.queue({ view: view.id, limit: '500' });
    await r.api.queue({ view: 'all', q: 'readiness', limit: '500' });
    await r.api.queueSettings();
    for (const item of first.items.slice(0, 12)) await r.api.queue({ view: 'all', q: item.title, limit: '500' });

    expect(r.github.writeLog.list(), 'GitHub write log').toEqual([]);
    expect(r.ado.writeLog.list(), 'Azure DevOps write log').toEqual([]);
    for (const [name, mock] of [['GitHub', r.github], ['Azure DevOps', r.ado]] as const) {
      const asked = mock.requestLog.list();
      expect(asked.length, `${name} was asked something`).toBeGreaterThan(20);
      for (const e of asked) {
        expect(['GET', 'HEAD', 'POST'], `${name} ${e.method} ${e.path}`).toContain(e.method);
        // A POST is a read only where the platform's API takes a query in a POST: GraphQL, or Azure DevOps' own query endpoints.
        if (e.method === 'POST' && e.graphql !== undefined) expect(e.graphql.query, `${name} ${e.path}`).not.toMatch(/^\s*mutation\b/);
      }
    }
  }, 120_000);

  it('the app\'s own writes (settings) change nothing on a platform either', async () => {
    const r = await readinessRig();
    await r.api.setQueueSettings({ showDrafts: false });
    await r.api.setQueueSettings({ showDrafts: true });
    expect(r.github.writeLog.list()).toEqual([]);
    expect(r.ado.writeLog.list()).toEqual([]);
  }, 120_000);
});
