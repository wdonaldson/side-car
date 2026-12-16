import { existsSync, mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { alwaysOpen } from '../background-gate.js';
import { isPaused, pausePath, setPaused } from '../pause.js';

// @AC-F00-9.4: the user can pause everything from the command line: one file, checked before every lease.

const dirs: string[] = [];
afterEach(() => {
  while (dirs.length > 0) rmSync(dirs.pop() as string, { recursive: true, force: true });
});
const tmp = (): string => {
  const d = mkdtempSync(join(tmpdir(), 'prdash-pause-'));
  dirs.push(d);
  return d;
};

describe('the pause file', () => {
  it('is $PRDASH_HOME/PAUSE; pausing creates it, resuming removes it, and both are safe to repeat', () => {
    const dir = tmp();
    expect(pausePath(dir)).toBe(join(dir, 'PAUSE'));
    expect(isPaused(dir)).toBe(false);
    setPaused(dir, true, 1_000);
    setPaused(dir, true, 2_000);
    expect(isPaused(dir)).toBe(true);
    expect(existsSync(join(dir, 'PAUSE'))).toBe(true);
    setPaused(dir, false);
    setPaused(dir, false);
    expect(isPaused(dir)).toBe(false);
  });

  it('works with no data dir yet, and with no service or worker running', () => {
    const dir = join(tmp(), 'not-yet');
    expect(isPaused(dir)).toBe(false);
    setPaused(dir, true, 1);
    expect(isPaused(dir)).toBe(true);
  });
});

describe('the background gate default', () => {
  it('allows everything until the composition root passes the settings section\'s gate', async () => {
    await expect(alwaysOpen.allow(Date.now(), { level: 'source', key: 'gh' })).resolves.toEqual({ allowed: true, catchUp: false });
  });
});
