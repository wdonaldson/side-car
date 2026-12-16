import { MigrationFailedError, NewerDatabaseError, type MigrationReport } from '../../storage/index.js';
import { describe, expect, it } from 'vitest';
import { runUpgrade, type UpgradePorts } from '../upgrade.js';
import type { DatabaseCheck } from '../version-guard.js';
import type { DrainResult } from '../drain.js';

// `prdash upgrade` (ADR-0020): check, drain, stop, back up and migrate, start. The order is the safety: nothing is
// stopped or changed until the check and the drain have said it is safe, and a failure says what state things are in.

function ports(over: { check?: DatabaseCheck; drain?: DrainResult; migrateError?: Error } = {}): { ports: UpgradePorts; calls: string[]; said: string[] } {
  const calls: string[] = [];
  const said: string[] = [];
  const check: DatabaseCheck = over.check ?? { kind: 'needs-migration', schema: 1, known: 4 };
  const p: UpgradePorts = {
    check: () => (calls.push('check'), check),
    drain: () => (calls.push('drain'), Promise.resolve(over.drain ?? { kind: 'none' })),
    stop: () => (calls.push('stop'), Promise.resolve()),
    migrate: () => {
      calls.push('migrate');
      return over.migrateError ? Promise.reject(over.migrateError) : Promise.resolve({ from: 1, to: 4, backupPath: '/data/backups/prdash-1-4-20260302T100000Z.db' });
    },
    start: () => (calls.push('start'), Promise.resolve({ url: 'http://127.0.0.1:1234/' })),
    say: (m) => void said.push(m),
  };
  return { ports: p, calls, said };
}

const report: MigrationReport = { restored: true, from: 1, to: 4, migration: { version: 3, section: 'activity' }, error: 'boom', backupPath: '/data/backups/x.db', failedDbPath: '/data/backups/failed.db', text: 'Migration 3 failed ...' };

describe('runUpgrade', () => {
  it('checks, drains, stops, migrates, then starts, in that order', async () => {
    const t = ports();
    const r = await runUpgrade(t.ports);
    expect(t.calls).toEqual(['check', 'drain', 'stop', 'migrate', 'start']);
    expect(r).toEqual({ kind: 'done', url: 'http://127.0.0.1:1234/', from: 1, to: 4, migrated: true, backupPath: '/data/backups/prdash-1-4-20260302T100000Z.db' });
  });

  it('refuses a database newer than this build before it drains or stops anything', async () => {
    const t = ports({ check: { kind: 'newer', schema: 5, known: 4, lastOpenedBy: '0.3.0' } });
    const r = await runUpgrade(t.ports);
    expect(t.calls).toEqual(['check']);
    expect(r.kind).toBe('refused-newer');
    expect((r as { error: Error }).error).toBeInstanceOf(NewerDatabaseError);
  });

  it('leaves everything running when reviews do not finish in time', async () => {
    const t = ports({ drain: { kind: 'timeout', running: 2, waitedMs: 120_000 } });
    const r = await runUpgrade(t.ports);
    expect(t.calls).toEqual(['check', 'drain']);
    expect(r).toEqual({ kind: 'drain-timeout', running: 2, waitedMs: 120_000 });
  });

  it('with nothing to migrate it still drains, stops and starts, so the new code is the code that runs, and takes no backup', async () => {
    const t = ports({ check: { kind: 'current', schema: 4, known: 4, lastOpenedBy: '0.1.0' } });
    const r = await runUpgrade(t.ports);
    expect(t.calls).toEqual(['check', 'drain', 'stop', 'start']);
    expect(r).toMatchObject({ kind: 'done', migrated: false, from: 4, to: 4, backupPath: null });
  });

  it('a new install just migrates (creates) and starts', async () => {
    const t = ports({ check: { kind: 'new', known: 4 } });
    const r = await runUpgrade(t.ports);
    expect(t.calls).toEqual(['check', 'drain', 'stop', 'migrate', 'start']);
    expect(r.kind).toBe('done');
  });

  it('a failed migration is reported with its report, and nothing is started on a half-migrated database', async () => {
    const t = ports({ migrateError: new MigrationFailedError(report) });
    const r = await runUpgrade(t.ports);
    expect(t.calls).toEqual(['check', 'drain', 'stop', 'migrate']);
    expect(r).toMatchObject({ kind: 'migration-failed' });
    expect((r as { error: MigrationFailedError }).error.report.restored).toBe(true);
  });

  it('an error that is not a migration failure is not swallowed', async () => {
    const t = ports({ migrateError: new Error('disk is full') });
    await expect(runUpgrade(t.ports)).rejects.toThrow('disk is full');
  });

  it('says what it is doing, step by step', async () => {
    const t = ports();
    await runUpgrade(t.ports);
    expect(t.said.join('\n')).toMatch(/stopping/i);
    expect(t.said.join('\n')).toMatch(/schema 1 to 4/);
    expect(t.said.join('\n')).toMatch(/starting/i);
  });
});
