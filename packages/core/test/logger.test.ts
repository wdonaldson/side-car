import { describe, expect, it } from 'vitest';
import {
  Secret,
  createLoggerFactory,
  currentCorrelation,
  isNamespace,
  memoryDestination,
  withCorrelation,
} from '../src/index.js';

// A clearly fake canary: never a real credential.
const CANARY = 'canary-secret-do-not-use-0000';
const NS = 'prdash:sync:poller';

function setup(level: 'trace' | 'debug' | 'info' = 'info') {
  const out = memoryDestination();
  const factory = createLoggerFactory({ destination: out, level });
  return { out, factory, log: factory.log(NS) };
}

describe('namespace', () => {
  it('accepts prdash:<section>:<component>', () => {
    for (const ns of ['prdash:sync:poller', 'prdash:review-engine:runner', 'prdash:web:ui.diff']) {
      expect(isNamespace(ns)).toBe(true);
    }
  });

  it('rejects anything else, and the factory refuses it', () => {
    const { factory } = setup();
    for (const ns of ['sync:poller', 'prdash:sync', 'prdash::poller', 'prdash:Sync:poller', 'prdash:sync:poller:x', 'prdash:sync: poller', '']) {
      expect(isNamespace(ns)).toBe(false);
      expect(() => factory.log(ns as never)).toThrow(/namespace/i);
    }
  });
});

describe('logger', () => {
  it('writes one JSON line per entry with level, time, ns, evt and data @AC-F00-8.4', () => {
    const { out, log } = setup();
    log.info('sync.cycle.done', { prs: 3 });
    expect(out.entries()).toHaveLength(1);
    const [e] = out.entries();
    expect(e).toMatchObject({ level: 'info', ns: NS, evt: 'sync.cycle.done', data: { prs: 3 } });
    expect(typeof e?.['time']).toBe('string');
    expect(Number.isNaN(Date.parse(String(e?.['time'])))).toBe(false);
  });

  it('has all six levels and honours the configured level', () => {
    const { out, log } = setup('info');
    log.trace('t');
    log.debug('d');
    log.info('i');
    log.warn('w');
    log.error('e');
    log.fatal('f');
    expect(out.entries().map((e) => e['level'])).toEqual(['info', 'warn', 'error', 'fatal']);
    const verbose = setup('trace');
    verbose.log.trace('t');
    verbose.log.debug('d');
    expect(verbose.out.entries().map((e) => e['evt'])).toEqual(['t', 'd']);
  });

  it('child(component) extends the component and keeps the section', () => {
    const { out, log } = setup();
    log.child('lease').info('lease.taken');
    expect(out.entries()[0]?.['ns']).toBe('prdash:sync:poller.lease');
    expect(() => log.child('Bad Name')).toThrow(/namespace/i);
  });

  it('cannot have its reserved fields overwritten by data', () => {
    const { out, log } = setup();
    log.info('real.evt', { evt: 'fake', ns: 'fake', level: 'fake', time: 'fake' });
    expect(out.entries()[0]).toMatchObject({ evt: 'real.evt', ns: NS, level: 'info' });
    expect(out.entries()[0]?.['time']).not.toBe('fake');
  });

  it('does not throw on circular data and serializes Errors', () => {
    const { out, log } = setup();
    const loop: Record<string, unknown> = { a: 1 };
    loop['self'] = loop;
    expect(() => log.info('loop', loop)).not.toThrow();
    log.error('failed', { err: new Error('boom') });
    const e = out.entries()[1] as { data: { err: { message: string; stack: string } } };
    expect(e.data.err.message).toBe('boom');
    expect(e.data.err.stack).toContain('Error: boom');
  });
});

describe('correlation', () => {
  it('stamps every entry inside withCorrelation, across awaits and timers @AC-F00-8.4', async () => {
    const { out, log } = setup();
    await withCorrelation('req-1', async () => {
      log.info('a');
      await Promise.resolve();
      log.info('b');
      await new Promise((r) => setTimeout(r, 5));
      log.info('c');
    });
    expect(out.entries().map((e) => e['reqId'])).toEqual(['req-1', 'req-1', 'req-1']);
  });

  it('carries the full set of ids and merges nested scopes', () => {
    const { out, log, factory } = setup();
    factory.withCorrelation({ reqId: 'r', principalId: 'p' }, () => {
      factory.withCorrelation({ jobId: 'j', reqId: 'r2' }, () => log.info('inner'));
      log.info('outer');
    });
    expect(out.entries()[0]).toMatchObject({ reqId: 'r2', principalId: 'p', jobId: 'j' });
    expect(out.entries()[1]).toMatchObject({ reqId: 'r', principalId: 'p' });
    expect(out.entries()[1]).not.toHaveProperty('jobId');
  });

  it('keeps concurrent scopes apart', async () => {
    const { out, log } = setup();
    const run = (id: string, delay: number) =>
      withCorrelation(id, async () => {
        await new Promise((r) => setTimeout(r, delay));
        log.info('done', { who: id });
      });
    await Promise.all([run('one', 10), run('two', 1)]);
    for (const e of out.entries()) expect(e['reqId']).toBe((e['data'] as { who: string }).who);
  });

  it('adds no ids outside a scope, and exposes the current ones', () => {
    const { out, log } = setup();
    log.info('bare');
    expect(out.entries()[0]).not.toHaveProperty('reqId');
    expect(currentCorrelation()).toEqual({});
    withCorrelation({ runId: 'run-9' }, () => expect(currentCorrelation()).toEqual({ runId: 'run-9' }));
  });

  it('returns what fn returns', () => {
    expect(withCorrelation('x', () => 7)).toBe(7);
  });
});

describe('redaction', () => {
  it('never lets a canary Secret reach the output, however it is logged @TM-SECRET-LOG @AC-F00-8.4', () => {
    const { out, log } = setup('trace');
    const s = new Secret(CANARY);
    const err = Object.assign(new Error('auth failed'), { credential: s, token: CANARY });
    log.info('a', { s });
    log.info('b', { deep: { list: [s, { s }] } });
    log.warn('c', { token: CANARY, password: CANARY, headers: { Authorization: `Bearer ${CANARY}` } });
    log.error('d', { err });
    log.debug('e', { text: `${s}`, json: JSON.stringify(s) });
    log.trace('f', { map: new Map([['apiKey', CANARY]]) });
    expect(out.entries()).toHaveLength(6);
    expect(out.text()).not.toContain(CANARY);
    expect(out.text()).toContain('[secret]');
  });

  it('scrubs token-shaped strings from data and from the event name', () => {
    const { out, log } = setup();
    const ghp = `ghp_${'a'.repeat(36)}`;
    const ant = `sk-ant-${'b'.repeat(30)}`;
    log.info(`call.with.${ghp}`, { url: `https://x/?t=${ant}`, header: 'Bearer abcdefghijklmnop1234' });
    for (const leaked of [ghp, ant, 'abcdefghijklmnop1234']) expect(out.text()).not.toContain(leaked);
  });

  it('keeps ordinary data readable', () => {
    const { out, log } = setup();
    log.info('ok', { prKey: 'gh:github.com/acme/api#123', tokens: 1200, state: 'open' });
    expect(out.entries()[0]?.['data']).toEqual({ prKey: 'gh:github.com/acme/api#123', tokens: 1200, state: 'open' });
  });

  it('redacts inside correlation ids too', () => {
    const { out, factory, log } = setup();
    factory.withCorrelation({ reqId: `ghp_${'z'.repeat(36)}` }, () => log.info('x'));
    expect(out.text()).not.toContain('ghp_zzzz');
  });
});
