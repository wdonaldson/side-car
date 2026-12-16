import { describe, expect, it } from 'vitest';
import { FaultSet, ScenarioError, createFixedClock, resolveListen } from '../src/index.js';

describe('fixed clock', () => {
  it('starts where told, moves only when asked, and refuses a bad start', () => {
    const c = createFixedClock('2026-03-02T10:00:00Z');
    expect(c.now()).toBe(Date.parse('2026-03-02T10:00:00Z'));
    c.advance(1500);
    expect(c.now()).toBe(Date.parse('2026-03-02T10:00:01.500Z'));
    c.set(0);
    expect(c.now()).toBe(0);
    expect(() => createFixedClock('later')).toThrow(TypeError);
  });
});

describe('fault set', () => {
  type F = { kind: string; times?: number; pathPrefix?: string };

  it('spends only the faults a caller accepts', () => {
    const set = new FaultSet<F>([{ kind: 'a', times: 1 }, { kind: 'b', times: 1 }]);
    expect(set.take('/x', (f) => f.kind === 'a').map((f) => f.kind)).toEqual(['a']);
    expect(set.list().map((f) => f.kind)).toEqual(['b']);
  });

  it('copies what it is given, lists copies and clears', () => {
    const f: F = { kind: 'a' };
    const set = new FaultSet<F>([f]);
    f.kind = 'changed';
    expect(set.list()).toEqual([{ kind: 'a' }]);
    set.clear();
    expect(set.list()).toEqual([]);
  });

  it('spends `times`, and matches only paths under `pathPrefix`', () => {
    const set = new FaultSet<F>([{ kind: 'twice', times: 2 }, { kind: 'jobs', pathPrefix: '/jobs' }]);
    expect(set.take('/x').map((f) => f.kind)).toEqual(['twice']);
    expect(set.take('/jobs/1').map((f) => f.kind)).toEqual(['twice', 'jobs']);
    expect(set.take('/x').map((f) => f.kind)).toEqual([]);
  });
});

describe('scenario error', () => {
  it('lists every problem in its message', () => {
    const e = new ScenarioError(['a is wrong', 'b is wrong']);
    expect(e.problems).toHaveLength(2);
    expect(e.message).toMatch(/a is wrong[\s\S]*b is wrong/);
    expect(e).toBeInstanceOf(Error);
  });
});

describe('listen options', () => {
  it('defaults to loopback on an ephemeral port, and takes a bare port or an options object', () => {
    expect(resolveListen(undefined)).toEqual({ host: '127.0.0.1', port: 0 });
    expect(resolveListen(4010)).toEqual({ host: '127.0.0.1', port: 4010 });
    expect(resolveListen({ host: '127.0.0.1', port: 4020 })).toEqual({ host: '127.0.0.1', port: 4020 });
    expect(resolveListen({})).toEqual({ host: '127.0.0.1', port: 0 });
  });

  it('refuses any address that is not loopback', () => {
    for (const host of ['0.0.0.0', '::', '192.168.1.5', 'localhost', '']) {
      expect(() => resolveListen({ host: host as '127.0.0.1' }), host).toThrow(/loopback/i);
    }
  });
});
