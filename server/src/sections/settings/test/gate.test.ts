import type { Clock, Ids, Principal, ScopeRef, Ulid } from '@prdash/contracts';
import { describe, expect, it } from 'vitest';
import { createMemoryScopeTree } from '../adapters/memory-scope-tree.js';
import { createMemorySettingsStore } from '../adapters/memory-store.js';
import { createBackgroundGate, createFakeGate } from '../domain/gate.js';
import { createSettingsRegistry } from '../domain/registry.js';
import { createSettings, GLOBAL } from '../domain/settings.js';
import { createTimeModel, registerTimeSettings, TIME_KEYS } from '../domain/time.js';

// #152: outside the active window the worker makes no platform calls of its own; a manual refresh still syncs (it never
// asks the gate); when the window opens after a gap, exactly one catch-up sync runs. The end-to-end count against the
// mock servers lands with the sync scheduler (T064); here a counting fake stands in for the platform.

const me: Principal = { id: 'me' as Ulid, kind: 'local' };
const source: ScopeRef = { level: 'source', key: 'gh:github.com' };
const org: ScopeRef = { level: 'org', key: 'gh:github.com/acme' };
const repo: ScopeRef = { level: 'repo', key: 'gh:github.com/acme/api' };
const z = (iso: string): number => Date.parse(iso);

function setup() {
  const tree = createMemoryScopeTree();
  tree.add(source, GLOBAL);
  tree.add(org, source);
  tree.add(repo, org);
  const registry = createSettingsRegistry();
  registerTimeSettings(registry, { timeZone: 'Europe/Berlin', locale: 'de-DE' });
  let n = 0;
  const clock: Clock = { now: () => 1, localDay: () => '2026-12-16' };
  const ids: Ids = { ulid: () => `G${++n}` as Ulid };
  const settings = createSettings({ registry, store: createMemorySettingsStore(), tree, clock, ids });
  return { settings, gate: createBackgroundGate({ time: createTimeModel(settings), principal: me }) };
}

describe('the gate decides from the window in force at the scope @AC-F00-9.5', () => {
  it('allows inside the default window and refuses outside it, saying when it opens', async () => {
    const { gate } = setup();
    expect(await gate.allow(z('2026-12-16T15:00:00Z'), source)).toEqual({ allowed: true, catchUp: false }); // Wed 10:00 ET
    expect(await gate.allow(z('2026-12-17T01:30:00Z'), source)).toEqual({ allowed: false, reason: 'outside-active-hours', until: z('2026-12-17T11:00:00Z') }); // Wed 20:30 ET -> Thu 06:00 ET
  });

  it('refuses all weekend and says Monday', async () => {
    const { gate } = setup();
    expect(await gate.allow(z('2026-12-20T17:00:00Z'), repo)).toMatchObject({ allowed: false, until: z('2026-12-21T11:00:00Z') });
  });

  it('holds a repo with its own window to it, while its siblings keep Global', async () => {
    const { gate, settings } = setup();
    await settings.set(TIME_KEYS.activeHours, repo, { timeZone: 'Asia/Kolkata', days: ['mon', 'tue', 'wed', 'thu', 'fri'], start: '09:00', end: '18:00' }, me);
    const at = z('2026-12-16T20:00:00Z'); // Wed 15:00 ET, 01:30 Thu in India
    expect(await gate.allow(at, repo)).toMatchObject({ allowed: false, until: z('2026-12-17T03:30:00Z') });
    expect(await gate.allow(at, org)).toMatchObject({ allowed: true });
  });

  it('follows daylight saving: the same 06:00 Monday opening is one UTC hour earlier after spring forward', async () => {
    const { gate } = setup();
    expect(await gate.allow(z('2027-03-13T12:00:00Z'), source)).toMatchObject({ allowed: false, until: z('2027-03-15T10:00:00Z') });
    expect(await gate.allow(z('2027-03-15T09:59:59Z'), source)).toMatchObject({ allowed: false });
    expect(await gate.allow(z('2027-03-15T10:00:00Z'), source)).toMatchObject({ allowed: true });
  });
});

describe('one catch-up when the window opens @AC-F00-9.5', () => {
  it('reports catchUp once after a closed spell, per scope, never on a first call', async () => {
    const { gate } = setup();
    const closed = z('2026-12-20T17:00:00Z');
    const open = z('2026-12-21T12:00:00Z');
    expect(await gate.allow(open, source)).toEqual({ allowed: true, catchUp: false }); // first ever call
    await gate.allow(closed, source);
    await gate.allow(closed + 300_000, source);
    await gate.allow(closed, repo);
    expect(await gate.allow(open, source)).toEqual({ allowed: true, catchUp: true });
    expect(await gate.allow(open + 300_000, source)).toEqual({ allowed: true, catchUp: false });
    expect(await gate.allow(open, repo)).toEqual({ allowed: true, catchUp: true }); // each scope catches up once
  });
});

describe('a scheduler held to the gate makes no call outside the window @AC-F00-9.5', () => {
  /** What the sync scheduler will do each tick: ask the gate, and call the platform only if allowed. */
  async function run(from: number, to: number, tickMs: number) {
    const { gate } = setup();
    const calls: { at: number; catchUp: boolean }[] = [];
    for (let t = from; t <= to; t += tickMs) {
      const d = await gate.allow(t, source);
      if (d.allowed) calls.push({ at: t, catchUp: d.catchUp });
    }
    return { calls };
  }

  it('Friday 18:00 ET to Monday 08:00 ET, every 5 minutes: no call between Friday 20:00 and Monday 06:00, one catch-up at the opening', async () => {
    const { calls } = await run(z('2026-12-18T23:00:00Z'), z('2026-12-21T13:00:00Z'), 5 * 60_000); // Fri 18:00 -> Mon 08:00
    const closeAt = z('2026-12-19T01:00:00Z'); // Fri 20:00
    const openAt = z('2026-12-21T11:00:00Z'); // Mon 06:00
    expect(calls.filter((c) => c.at >= closeAt && c.at < openAt)).toEqual([]);
    expect(calls.filter((c) => c.at < closeAt).length).toBe(24); // 18:00 .. 19:55 ET
    expect(calls.filter((c) => c.catchUp)).toEqual([{ at: openAt, catchUp: true }]);
    expect(calls.filter((c) => c.at >= openAt).length).toBe(25); // 06:00 .. 08:00 ET inclusive
  });
});

describe('the fake gate for the worker\'s tests', () => {
  it('opens and closes by hand, records every question, and reports one catch-up', async () => {
    const gate = createFakeGate('closed');
    expect(await gate.allow(1, source)).toEqual({ allowed: false, reason: 'outside-active-hours', until: undefined });
    gate.close(5_000);
    expect(await gate.allow(2, source)).toEqual({ allowed: false, reason: 'outside-active-hours', until: 5_000 });
    gate.open();
    expect(await gate.allow(3, source)).toEqual({ allowed: true, catchUp: true });
    expect(await gate.allow(4, source)).toEqual({ allowed: true, catchUp: false });
    expect(gate.calls.map((c) => c.now)).toEqual([1, 2, 3, 4]);
  });
});
