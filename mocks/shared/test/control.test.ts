import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import Fastify from 'fastify';
import { afterEach, describe, expect, it } from 'vitest';
import { LoopbackListener, ScenarioError, WriteLog, createFixedClock, isWrite, loadScenario, parseOffline, scenarioNames } from '../src/index.js';

const dirs: string[] = [];
afterEach(() => {
  for (const d of dirs.splice(0)) rmSync(d, { recursive: true, force: true });
});
const scenarioDir = (files: Record<string, unknown>): string => {
  const dir = mkdtempSync(join(tmpdir(), 'prdash-scn-'));
  dirs.push(dir);
  for (const [name, json] of Object.entries(files)) writeFileSync(join(dir, `${name}.json`), JSON.stringify(json));
  return dir;
};

describe('write log', () => {
  it('numbers each write, stamps it with the mock clock and counts the applied ones', () => {
    const log = new WriteLog(createFixedClock('2026-03-02T10:00:00Z'));
    log.record({ method: 'POST', url: '/x', status: 201, login: 'a', body: { body: 'hi' } });
    log.record({ method: 'PUT', url: '/y', status: 403 });
    expect(log.list().map((w) => [w.seq, w.at, w.status])).toEqual([[1, '2026-03-02T10:00:00.000Z', 201], [2, '2026-03-02T10:00:00.000Z', 403]]);
    expect(log.applied()).toHaveLength(1);
    log.clear();
    expect(log.list()).toEqual([]);
  });

  it('treats reads as reads, whatever the verb', () => {
    expect(isWrite('GET', '/a', false)).toBe(false);
    expect(isWrite('POST', '/graphql', true)).toBe(false);
    expect(isWrite('POST', '/graphql', false)).toBe(true);
    expect(isWrite('DELETE', '/a', false)).toBe(true);
    expect(isWrite('POST', '/__mock/scenario', false)).toBe(false);
  });
});

describe('scenario files', () => {
  it('lists names and resolves `extends` with the variant keys on top', () => {
    const dir = scenarioDir({ default: { name: 'default', now: 'x', faults: {} }, slow: { name: 'slow', extends: 'default', faults: { github: [] } } });
    expect(scenarioNames(dir)).toEqual(['default', 'slow']);
    expect(loadScenario('slow', dir)).toEqual({ name: 'slow', now: 'x', faults: { github: [] } });
  });

  it('refuses unknown names, path tricks, a chain of extends and a missing parent', () => {
    const dir = scenarioDir({ a: { name: 'a' }, b: { name: 'b', extends: 'a' }, c: { name: 'c', extends: 'b' }, d: { name: 'd', extends: 'zzz' } });
    expect(() => loadScenario('nope', dir)).toThrow(ScenarioError);
    expect(() => loadScenario('../default', dir)).toThrow(/Unknown scenario/);
    expect(() => loadScenario('c', dir)).toThrow(/only one/);
    expect(() => loadScenario('d', dir)).toThrow(/not a scenario/);
  });

  it('ships the default scenario', () => {
    expect(scenarioNames()).toContain('default');
    expect((loadScenario('default') as { name: string }).name).toBe('default');
  });
});

describe('offline', () => {
  it('parses the header form', () => {
    expect(parseOffline(undefined, undefined)).toEqual({ kind: 'offline', mode: 'reset' });
    expect(parseOffline('refused', '2000')).toEqual({ kind: 'offline', mode: 'refused', forMs: 2000 });
    expect(() => parseOffline('down', undefined)).toThrow(/Bad mode/);
    expect(() => parseOffline('refused', 'soon')).toThrow(/Bad duration/);
  });

  it('refuses connections, then listens again on the same port', async () => {
    const app = Fastify();
    app.get('/', () => ({ ok: true }));
    const listener = new LoopbackListener(app);
    const url = await listener.listen();
    try {
      expect((await fetch(url)).status).toBe(200);
      listener.refuse();
      await expect(fetch(url)).rejects.toMatchObject({ cause: { code: 'ECONNREFUSED' } });
      await listener.restore();
      expect((await fetch(url)).status).toBe(200);
      listener.refuse(30);
      await new Promise((r) => setTimeout(r, 120));
      expect((await fetch(url)).status).toBe(200);
    } finally {
      listener.dispose();
      await app.close();
    }
  });
});
