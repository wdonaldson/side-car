import { mkdtempSync, readFileSync, readdirSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { logsDir, resolveDataDir } from '../data-dir.js';
import { createRotatingLogs } from '../logging.js';

const dirs: string[] = [];
afterEach(() => {
  while (dirs.length > 0) rmSync(dirs.pop() as string, { recursive: true, force: true });
});

describe('rotated log files (AC-F00-9.1: rotated logs)', () => {
  it('writes JSON lines with the namespace to <dataDir>/logs, and rotates by size, keeping a limited number', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'prdash-logs-'));
    dirs.push(dir);
    const logs = await createRotatingLogs({ dataDir: dir, name: 'prdash-worker', size: '1k', keep: 3 });
    const log = logs.factory.log('prdash:service:process');
    for (let i = 0; i < 200; i++) {
      log.info('tick', { i, filler: 'x'.repeat(40) });
      if (i % 10 === 0) await new Promise((r) => setTimeout(r, 20)); // the size check runs as the stream flushes
    }
    await logs.close();

    const files = readdirSync(logsDir(dir)).filter((f) => f.startsWith('prdash-worker') && f.endsWith('.log'));
    expect(files.length).toBeGreaterThan(1);
    expect(files.length).toBeLessThanOrEqual(3 + 1); // the limit counts the older files; the current one is extra
    const lines = files.flatMap((f) => readFileSync(join(logsDir(dir), f), 'utf8').split('\n').filter(Boolean));
    expect(lines.length).toBeGreaterThan(0);
    expect(JSON.parse(lines[0] as string)).toMatchObject({ ns: 'prdash:service:process', evt: 'tick' });
  });
});

describe('data dir', () => {
  it('is PRDASH_HOME when set, else ~/.review-queue', () => {
    expect(resolveDataDir({ PRDASH_HOME: '/data/prdash' }, '/home/u')).toBe('/data/prdash');
    expect(resolveDataDir({}, '/home/u')).toBe(join('/home/u', '.review-queue'));
    expect(resolveDataDir({ PRDASH_HOME: '' }, '/home/u')).toBe(join('/home/u', '.review-queue'));
  });
});
