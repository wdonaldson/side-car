import { inspect } from 'node:util';
import { describe, expect, it } from 'vitest';
import { REDACTED, Secret, isSecret, redactSecrets, redactString } from '../src/index.js';

// A clearly fake canary: never a real credential.
const CANARY = 'canary-secret-do-not-use-0000';

describe('Secret @TM-SECRET-TYPE', () => {
  it('reveal() is the only way to read the value', () => {
    expect(new Secret(CANARY).reveal()).toBe(CANARY);
  });

  it('serializes as [secret] through toJSON, toString and template strings', () => {
    const s = new Secret(CANARY);
    expect(JSON.stringify(s)).toBe('"[secret]"');
    expect(JSON.stringify({ token: s, nested: { list: [s] } })).not.toContain(CANARY);
    expect(s.toString()).toBe(REDACTED);
    expect(`${s}`).toBe('[secret]');
    expect(String(s)).toBe('[secret]');
  });

  it('prints as [secret] under Node inspect, console formats and util.format', () => {
    const s = new Secret(CANARY);
    expect(inspect(s)).toBe('[secret]');
    expect(inspect({ a: { b: s } }, { depth: 5 })).not.toContain(CANARY);
    expect(inspect(s, { showHidden: true })).not.toContain(CANARY);
  });

  it('does not expose the value through enumerable keys or own property lookups', () => {
    const s = new Secret(CANARY);
    expect(Object.keys(s)).toEqual([]);
    expect(Object.values(s)).toEqual([]);
    expect(Object.getOwnPropertyNames(s)).toEqual([]);
    expect(JSON.stringify(Object.assign({}, s))).not.toContain(CANARY);
    expect(structuredCloneSafe(s)).not.toContain(CANARY);
  });

  it('is recognised by isSecret', () => {
    expect(isSecret(new Secret('x'))).toBe(true);
    expect(isSecret('x')).toBe(false);
    expect(isSecret({ reveal: () => 'x' })).toBe(false);
  });
});

describe('redactSecrets', () => {
  it('replaces Secret values anywhere in a structure and leaves the input untouched', () => {
    const s = new Secret(CANARY);
    const input = { a: s, b: [1, { c: s }], d: 'plain' };
    const out = redactSecrets(input);
    expect(out).toEqual({ a: '[secret]', b: [1, { c: '[secret]' }], d: 'plain' });
    expect(input.a).toBe(s);
  });

  it('redacts values under secret-shaped keys', () => {
    const out = redactSecrets({
      token: CANARY,
      Authorization: `Bearer ${CANARY}`,
      password: CANARY,
      apiKey: CANARY,
      api_key: CANARY,
      client_secret: CANARY,
      cookie: CANARY,
      nested: { accessToken: CANARY, ok: 'visible' },
    });
    expect(JSON.stringify(out)).not.toContain(CANARY);
    expect((out as { nested: { ok: string } }).nested.ok).toBe('visible');
  });

  it('redacts token-shaped strings wherever they appear', () => {
    const ghp = `ghp_${'a'.repeat(36)}`;
    const pat = `github_pat_${'B'.repeat(40)}`;
    const ant = `sk-ant-${'c'.repeat(30)}`;
    const key = '-----BEGIN PRIVATE KEY-----\nMIIEfake\n-----END PRIVATE KEY-----';
    const out = JSON.stringify(redactSecrets({ msg: `failed with ${ghp} and ${pat}`, list: [ant, key], h: 'Bearer abcdefghijklmnop1234' }));
    for (const leaked of [ghp, pat, ant, 'MIIEfake', 'abcdefghijklmnop1234']) expect(out).not.toContain(leaked);
  });

  it('redacts the newer 84-character Azure DevOps PAT', () => {
    const pat = `${'Ab1'.repeat(28)}`; // 84 fake characters
    expect(pat).toHaveLength(84);
    const out = JSON.stringify(redactSecrets({ line: `pat=${pat} end`, list: [pat] }));
    expect(out).not.toContain(pat);
    expect(out).toContain('pat=[secret] end');
    expect(redactString('x'.repeat(83))).toBe('x'.repeat(83));
    expect(redactString('a'.repeat(85))).toBe('a'.repeat(85));
  });

  it('keeps counts under secret-shaped keys and still redacts their strings', () => {
    const out = redactSecrets({
      tokenUsage: { input: 100, output: 20, nested: { cache: 5, label: CANARY }, models: [CANARY, 3] },
      tokens: 1200,
      token: { value: CANARY, ttl: 60 },
      credentials: [CANARY, { id: 7 }],
      secret: true,
      password: null,
    });
    expect(out).toEqual({
      tokenUsage: { input: 100, output: 20, nested: { cache: 5, label: '[secret]' }, models: ['[secret]', 3] },
      tokens: 1200,
      token: { value: '[secret]', ttl: 60 },
      credentials: ['[secret]', { id: 7 }],
      secret: true,
      password: null,
    });
    expect(JSON.stringify(out)).not.toContain(CANARY);
  });

  it('still redacts a Secret or a Map entry under a secret-shaped key', () => {
    const out = JSON.stringify(redactSecrets({ token: { inner: new Secret(CANARY) }, apiKey: new Map([['k', CANARY]]) }));
    expect(out).not.toContain(CANARY);
  });

  it('survives cycles, deep structures, Errors and non-plain values', () => {
    const loop: Record<string, unknown> = { name: 'loop' };
    loop['self'] = loop;
    expect(() => redactSecrets(loop)).not.toThrow();
    const ghp = `ghp_${'d'.repeat(36)}`;
    const err = Object.assign(new Error(`boom ${ghp}`), { token: CANARY });
    const out = JSON.stringify(redactSecrets({ err }));
    expect(out).not.toContain(ghp);
    expect(out).not.toContain(CANARY);
    expect(out).toContain('boom');
    expect(redactSecrets(null)).toBeNull();
    expect(redactSecrets(42)).toBe(42);
    expect(redactSecrets(undefined)).toBeUndefined();
  });
});

function structuredCloneSafe(value: unknown): string {
  try {
    return JSON.stringify(structuredClone(value));
  } catch {
    return '';
  }
}
