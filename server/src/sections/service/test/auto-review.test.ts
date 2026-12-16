import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createBreaker, createKeyValueBreakerStore, BREAKER_STATE_KEY } from '../../agent-runner/index.js';
import { createActivity } from '../../activity/index.js';
import { MIGRATIONS, createSqliteActivityStore, createSqliteMeta, createUlids, openStorage, readPrincipalId } from '../../storage/index.js';
import { afterEach, describe, expect, it } from 'vitest';
import { readAutoReview, resumeAutoReview } from '../auto-review.js';
import { formatStatus, readStatus } from '../status.js';

// The cost breaker stops auto-review and stays stopped until the user says so (`prdash resume`). `prdash status` shows it,
// and resume closes it and records that it did, in Activity. Both work with the service and the worker down.

const T0 = Date.parse('2026-03-02T10:00:00Z');
const dirs: string[] = [];
afterEach(() => {
  while (dirs.length > 0) rmSync(dirs.pop() as string, { recursive: true, force: true });
});

async function rig(trip = true) {
  const dir = mkdtempSync(join(tmpdir(), 'prdash-autoreview-'));
  dirs.push(dir);
  const { db } = await openStorage({ dataDir: dir, migrations: MIGRATIONS, appVersion: '0.0.1', now: () => T0 });
  const breaker = createBreaker({ store: createKeyValueBreakerStore(createSqliteMeta(db), BREAKER_STATE_KEY), now: () => T0, maxFailures: () => 1 });
  if (trip) breaker.record({ runId: 'r1', outcome: 'failed', costMicros: null, p90Micros: null });
  const principalId = readPrincipalId(db);
  const entries = async () => {
    const activity = createActivity({ store: createSqliteActivityStore(db), clock: { now: () => T0, localDay: () => '' }, ids: { ulid: createUlids({ now: () => T0 }) } });
    return activity.query.list({ id: principalId, kind: 'local' }, { limit: 10 });
  };
  return { dir, db, entries };
}

describe('auto-review state, from the database alone', () => {
  it('reads as running on a data dir with no database, and as stopped with the reason once the breaker tripped', async () => {
    expect(readAutoReview(join(tmpdir(), 'prdash-no-such-dir'))).toEqual({ open: false });
    const r = await rig();
    expect(readAutoReview(r.dir)).toEqual({ open: true, since: T0, reason: '1 run failed in a row' });
  });

  it('shows in prdash status, with how to carry on', async () => {
    const r = await rig();
    const text = formatStatus(readStatus({ dataDir: r.dir, now: () => T0 }));
    expect(text).toMatch(/reviews\s+automatic reviews stopped: 1 run failed in a row/);
    expect(text).toMatch(/prdash resume/);
    const ok = await rig(false);
    expect(formatStatus(readStatus({ dataDir: ok.dir, now: () => T0 }))).toMatch(/reviews\s+automatic reviews on/);
  });
});

describe('resume closes the breaker', () => {
  it('clears it, says what had stopped, and records it in Activity', async () => {
    const r = await rig();
    const out = await resumeAutoReview({ dataDir: r.dir, now: () => T0 });
    expect(out).toEqual({ wasOpen: true, reason: '1 run failed in a row' });
    expect(readAutoReview(r.dir)).toEqual({ open: false });
    const [entry] = await r.entries();
    expect(entry?.data).toMatchObject({ kind: 'system', event: 'resumed', detail: 'Auto-review resumed (it had stopped: 1 run failed in a row)' });
  });

  it('does nothing, and writes nothing, when it was not stopped or there is no database', async () => {
    const ok = await rig(false);
    expect(await resumeAutoReview({ dataDir: ok.dir, now: () => T0 })).toEqual({ wasOpen: false });
    expect(await ok.entries()).toEqual([]);
    expect(await resumeAutoReview({ dataDir: join(tmpdir(), 'prdash-no-such-dir'), now: () => T0 })).toEqual({ wasOpen: false });
  });
});
