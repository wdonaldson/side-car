import { existsSync, lstatSync, readdirSync, mkdirSync, mkdtempSync, rmSync, symlinkSync, utimesSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { describeAgeTrim, describeTrim, dirSize, enforceAge, enforceQuota } from '../quota.js';

// ADR-0009: a disk quota for worktrees and logs, oldest idle first, with a plain Activity entry when it is hit. Removal is
// confined to direct children of a configured root, never follows a symlink, and never touches what is in use or brand new.

const NOW = Date.parse('2026-03-02T10:00:00Z');
const HOUR = 3_600_000;
const dirs: string[] = [];
afterEach(() => {
  while (dirs.length > 0) rmSync(dirs.pop() as string, { recursive: true, force: true });
});
const tmp = (): string => {
  const d = mkdtempSync(join(tmpdir(), 'prdash-quota-'));
  dirs.push(d);
  return d;
};
/** A folder of `bytes` bytes last touched `ageHours` ago. */
function folder(root: string, name: string, bytes: number, ageHours: number): string {
  const p = join(root, name);
  mkdirSync(join(p, 'src'), { recursive: true });
  writeFileSync(join(p, 'src', 'a.bin'), Buffer.alloc(bytes));
  const t = (NOW - ageHours * HOUR) / 1000;
  utimesSync(p, t, t);
  return p;
}
function file(root: string, name: string, bytes: number, ageHours: number): string {
  const p = join(root, name);
  writeFileSync(p, Buffer.alloc(bytes));
  const t = (NOW - ageHours * HOUR) / 1000;
  utimesSync(p, t, t);
  return p;
}

describe('worktrees: oldest idle first', () => {
  it('removes the oldest folders until the root is under its limit, and reports what it freed', async () => {
    const root = tmp();
    folder(root, 'wt-old', 400, 50);
    folder(root, 'wt-mid', 400, 30);
    folder(root, 'wt-new', 400, 10);
    const r = await enforceQuota({ root, maxBytes: 900, now: () => NOW, kind: 'folders' });
    expect(r.before).toBe(1200);
    expect(r.removed.map((x) => x.name)).toEqual(['wt-old']);
    expect(r.after).toBe(800);
    expect(r.stillOver).toBe(false);
    expect(existsSync(join(root, 'wt-old'))).toBe(false);
    expect(existsSync(join(root, 'wt-mid'))).toBe(true);
  });

  it('does nothing under the limit, and nothing when the root is not there', async () => {
    const root = tmp();
    folder(root, 'wt', 400, 50);
    expect(await enforceQuota({ root, maxBytes: 1000, now: () => NOW, kind: 'folders' })).toMatchObject({ removed: [], stillOver: false });
    expect(await enforceQuota({ root: join(root, 'nope'), maxBytes: 1, now: () => NOW, kind: 'folders' })).toMatchObject({ before: 0, removed: [], stillOver: false });
  });

  it('keeps what is in use and what is under an hour old, and says it is still over', async () => {
    const root = tmp();
    const busy = folder(root, 'wt-busy', 400, 90);
    folder(root, 'wt-fresh', 400, 0.5);
    folder(root, 'wt-idle', 400, 20);
    const r = await enforceQuota({ root, maxBytes: 100, now: () => NOW, kind: 'folders', inUse: () => [busy] });
    expect(r.removed.map((x) => x.name)).toEqual(['wt-idle']);
    expect(r.stillOver).toBe(true);
    expect(r.kept.map((x) => x.name).sort()).toEqual(['wt-busy', 'wt-fresh']);
  });

  it('never follows a symlink out of the root, and leaves loose files alone', async () => {
    const root = tmp();
    const outside = tmp();
    writeFileSync(join(outside, 'precious.txt'), 'keep');
    symlinkSync(outside, join(root, 'link'));
    writeFileSync(join(root, 'loose.txt'), Buffer.alloc(500));
    folder(root, 'wt', 400, 50);
    await enforceQuota({ root, maxBytes: 1, now: () => NOW, kind: 'folders' });
    expect(existsSync(join(outside, 'precious.txt'))).toBe(true);
    expect(existsSync(join(root, 'loose.txt'))).toBe(true);
    expect(existsSync(join(root, 'link'))).toBe(true);
  });

  it('refuses a root that is the home directory or the filesystem root', async () => {
    await expect(enforceQuota({ root: '/', maxBytes: 1, now: () => NOW, kind: 'folders' })).rejects.toThrow(/Refusing/);
    const home = tmp();
    await expect(enforceQuota({ root: home, maxBytes: 1, now: () => NOW, kind: 'folders', homeDir: home })).rejects.toThrow(/Refusing/);
  });
});

describe('logs: oldest file first, never the newest of each process', () => {
  it('removes old rotated files, and keeps the newest file of each process even when over', async () => {
    const root = tmp();
    file(root, 'prdash-worker.2026-02-27.1.log', 400, 90);
    file(root, 'prdash-worker.2026-02-28.1.log', 400, 60);
    file(root, 'prdash-worker.2026-03-02.1.log', 400, 1);
    file(root, 'prdash-service.2026-02-27.1.log', 400, 80);
    file(root, 'prdash-service.2026-03-01.1.log', 400, 20);
    const r = await enforceQuota({ root, maxBytes: 800, now: () => NOW, kind: 'files' });
    expect(r.removed.map((x) => x.name)).toEqual(['prdash-worker.2026-02-27.1.log', 'prdash-service.2026-02-27.1.log', 'prdash-worker.2026-02-28.1.log']);
    expect(existsSync(join(root, 'prdash-worker.2026-03-02.1.log'))).toBe(true);
    expect(existsSync(join(root, 'prdash-service.2026-03-01.1.log'))).toBe(true);
    expect(r.stillOver).toBe(false);
    const tight = await enforceQuota({ root, maxBytes: 10, now: () => NOW, kind: 'files' });
    expect(tight.removed).toEqual([]);
    expect(tight.stillOver).toBe(true);
  });
});

const DAY = 24 * HOUR;
/** A run folder `<root>/<day>/<runId>/` of `bytes` bytes, last touched `ageHours` ago. */
function run(root: string, day: string, id: string, bytes: number, ageHours: number): string {
  mkdirSync(join(root, day), { recursive: true });
  return folder(join(root, day), id, bytes, ageHours);
}

describe('run folders: <day>/<runId>, oldest first', () => {
  it('removes the oldest runs until under the limit, and the day folder that empties', async () => {
    const root = tmp();
    run(root, '2026-02-01', '01HOLD', 400, 30 * 24);
    run(root, '2026-02-20', '01HMID', 400, 10 * 24);
    run(root, '2026-02-20', '01HMID2', 400, 9 * 24);
    run(root, '2026-03-02', '01HNEW', 400, 3);
    const r = await enforceQuota({ root, maxBytes: 900, now: () => NOW, kind: 'runs' });
    expect(r.before).toBe(1600);
    expect(r.removed.map((x) => x.name)).toEqual(['2026-02-01/01HOLD', '2026-02-20/01HMID']);
    expect(existsSync(join(root, '2026-02-01'))).toBe(false);
    expect(readdirSync(join(root, '2026-02-20'))).toEqual(['01HMID2']);
    expect(r.stillOver).toBe(false);
  });

  it('leaves a run that is under an hour old, and one that is in use', async () => {
    const root = tmp();
    run(root, '2026-03-02', '01HLIVE', 400, 0.2);
    const busy = run(root, '2026-03-01', '01HBUSY', 400, 40);
    run(root, '2026-03-01', '01HIDLE', 400, 30);
    const r = await enforceQuota({ root, maxBytes: 100, now: () => NOW, kind: 'runs', inUse: () => [busy] });
    expect(r.removed.map((x) => x.name)).toEqual(['2026-03-01/01HIDLE']);
    expect(r.stillOver).toBe(true);
    expect(r.kept.map((x) => x.name).sort()).toEqual(['2026-03-01/01HBUSY', '2026-03-02/01HLIVE']);
  });

  it('never follows a link: a day folder or a run that is a symlink is left, and what it points at is untouched', async () => {
    const root = tmp();
    const outside = tmp();
    writeFileSync(join(outside, 'precious.txt'), 'keep me');
    symlinkSync(outside, join(root, '2026-01-01'));
    mkdirSync(join(root, '2026-01-02'));
    symlinkSync(outside, join(root, '2026-01-02', '01HLINK'));
    run(root, '2026-01-03', '01HREAL', 400, 40 * 24);
    const r = await enforceQuota({ root, maxBytes: 1, now: () => NOW, kind: 'runs' });
    expect(r.removed.map((x) => x.name)).toEqual(['2026-01-03/01HREAL']);
    expect(existsSync(join(outside, 'precious.txt'))).toBe(true);
    const aged = await enforceAge({ root, maxAgeMs: DAY, now: () => NOW, kind: 'runs' });
    expect(aged.removed).toEqual([]);
    expect(existsSync(join(outside, 'precious.txt'))).toBe(true);
  });
});

describe('trimming by age', () => {
  it('removes run folders older than the limit, whatever the total, and not the ones inside it', async () => {
    const root = tmp();
    run(root, '2026-01-10', '01HANCIENT', 10, 52 * 24);
    run(root, '2026-01-30', '01HJUSTOVER', 10, 31 * 24);
    run(root, '2026-02-10', '01HJUSTINSIDE', 10, 29 * 24);
    const r = await enforceAge({ root, maxAgeMs: 30 * DAY, now: () => NOW, kind: 'runs' });
    expect(r.removed.map((x) => x.name).sort()).toEqual(['2026-01-10/01HANCIENT', '2026-01-30/01HJUSTOVER']);
    expect(existsSync(join(root, '2026-01-10'))).toBe(false);
    expect(readdirSync(join(root, '2026-02-10'))).toEqual(['01HJUSTINSIDE']);
  });

  it('removes logs older than the limit, but never the newest file of each process', async () => {
    const root = tmp();
    file(root, 'prdash-worker.2026-02-10.1.log', 10, 20 * 24);
    file(root, 'prdash-worker.2026-02-20.1.log', 10, 10 * 24);
    file(root, 'prdash-worker.2026-02-28.1.log', 10, 2 * 24);
    file(root, 'prdash-service.2026-02-01.1.log', 10, 28 * 24);
    const r = await enforceAge({ root, maxAgeMs: 7 * DAY, now: () => NOW, kind: 'files' });
    expect(r.removed.map((x) => x.name).sort()).toEqual(['prdash-worker.2026-02-10.1.log', 'prdash-worker.2026-02-20.1.log']);
    // The service has been down for 28 days: its last log is still the one to read.
    expect(existsSync(join(root, 'prdash-service.2026-02-01.1.log'))).toBe(true);
  });

  it('leaves a folder that is in use however old it is, and does nothing for a missing root', async () => {
    const root = tmp();
    const busy = run(root, '2026-01-01', '01HBUSY', 10, 60 * 24);
    expect((await enforceAge({ root, maxAgeMs: DAY, now: () => NOW, kind: 'runs', inUse: () => [busy] })).removed).toEqual([]);
    expect(await enforceAge({ root: join(root, 'nope'), maxAgeMs: DAY, now: () => NOW, kind: 'runs' })).toMatchObject({ removed: [] });
  });

  it('refuses a root that is the home folder, like the size quota', async () => {
    const home = tmp();
    await expect(enforceAge({ root: home, maxAgeMs: DAY, now: () => NOW, kind: 'runs', homeDir: home })).rejects.toThrow(/Refusing/);
  });

  it('says it in plain words', () => {
    expect(describeAgeTrim('Run folders', 30, [{ name: 'a', bytes: 340 * 1024 ** 2 }, { name: 'b', bytes: 1024 ** 2 }])).toBe('Run folders older than 30 days were removed: 2 items, freeing 341 MB.');
    expect(describeAgeTrim('Run folders', 1, [{ name: 'a', bytes: 2048 }])).toBe('Run folders older than 1 day were removed: 1 item, freeing 2 KB.');
  });
});

describe('measuring and saying', () => {
  it('sums a folder without following links', () => {
    const root = tmp();
    const p = folder(root, 'wt', 300, 1);
    symlinkSync(root, join(p, 'loop'));
    expect(dirSize(p)).toBe(300 + lstatSync(join(p, 'loop')).size); // the link counts as itself; it is not followed (that would loop)
  });

  it('describes a trim in plain words, with sizes people can read', () => {
    const text = describeTrim('Worktrees', 5 * 1024 ** 3, { root: '/x', before: 6.2 * 1024 ** 3, after: 4.8 * 1024 ** 3, removed: [{ name: 'a', bytes: 1.4 * 1024 ** 3 }], kept: [], stillOver: false });
    expect(text).toBe('Worktrees were over their 5.0 GB limit (6.2 GB): removed 1 oldest idle item, freeing 1.4 GB. Now 4.8 GB.');
    const stuck = describeTrim('Logs', 100 * 1024 ** 2, { root: '/x', before: 300 * 1024 ** 2, after: 300 * 1024 ** 2, removed: [], kept: [{ name: 'a' }, { name: 'b' }], stillOver: true });
    expect(stuck).toBe('Logs are over their 100 MB limit (300 MB) and nothing more can be removed yet: 2 items are in use or too new. Raise the limit in Settings or free space.');
  });
});
