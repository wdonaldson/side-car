import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { Ulid } from '@prdash/contracts';
import { afterAll, describe, expect, it } from 'vitest';
import { MIGRATIONS, createHeartbeatWriter, openStorage } from '../../storage/index.js';
import { launcherEnv, loadFactor, scaled, until } from './pm2-helpers.js';

// #212: the PM2 suites wait with a ceiling that grows with machine load, and a timeout says what the worker was doing.

const dir = mkdtempSync(join(tmpdir(), 'prdash-helpers-'));
afterAll(() => rmSync(dir, { recursive: true, force: true }));

describe('waits for the PM2 suites (#212)', () => {
  it('stretches a wait by the machine load, never below the stated time, never past four times', () => {
    expect(loadFactor()).toBeGreaterThanOrEqual(1);
    expect(scaled(1_000)).toBeGreaterThanOrEqual(1_000);
    expect(scaled(1_000)).toBeLessThanOrEqual(4_000 * (Number(process.env['PRDASH_TEST_TIME_SCALE']) || 1));
  });

  it('on a timeout, names what it waited for and reports the worker heartbeat and the last log lines', async () => {
    launcherEnv(dir);
    const { db } = await openStorage({ dataDir: dir, migrations: MIGRATIONS, appVersion: '0.0.1', now: () => Date.now() });
    createHeartbeatWriter(db, () => Date.now() - 42_000).register('01HAAAAAAAAAAAAAAAAAAAAAAA' as Ulid, 999_999_999, '0.0.1');
    db.close();
    mkdirSync(join(dir, 'logs'), { recursive: true });
    writeFileSync(join(dir, 'logs', 'worker.log'), Array.from({ length: 30 }, (_, i) => `line ${i + 1}`).join('\n'));

    const err = await until('the worker heartbeat', () => undefined, 1).then(() => null, (e: Error) => e);
    expect(err?.message).toMatch(/^Timed out after \d+ s waiting for the worker heartbeat/);
    expect(err?.message).toMatch(/worker heartbeats: pid 999999999 0\.0\.1, last beat 4\d s ago, not running/);
    expect(err?.message).toContain('service file: absent');
    expect(err?.message).toContain('--- worker.log');
    expect(err?.message).toContain('line 30');
    expect(err?.message).toContain('line 16');
    expect(err?.message).not.toContain('line 15\n');
  });
});
