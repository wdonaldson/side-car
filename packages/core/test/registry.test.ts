import { describe, expect, it } from 'vitest';
import { RegistryError, createRegistry } from '../src/index.js';

interface Ext {
  readonly id: string;
  readonly contract: 'source-connector';
  readonly contractVersion: string;
}

const ext = (id: string, contractVersion = '1.2.0'): Ext => ({ id, contract: 'source-connector', contractVersion });
const make = () => createRegistry<Ext>({ contract: 'source-connector', hostVersion: '1.2.3' });

function codeOf(fn: () => unknown): string | undefined {
  try {
    fn();
  } catch (e) {
    return e instanceof RegistryError ? e.code : `not a RegistryError: ${String(e)}`;
  }
  return undefined;
}

describe('Registry', () => {
  it('starts empty and reports its contract and host version', () => {
    const r = make();
    expect(r.list()).toEqual([]);
    expect(r.get('github')).toBeUndefined();
    expect(r.contract).toBe('source-connector');
    expect(r.hostVersion).toBe('1.2.3');
  });

  it('registers by id, then get and list return it in registration order', () => {
    const r = make();
    const a = ext('github');
    const b = ext('ado');
    r.register(a);
    r.register(b);
    expect(r.get('github')).toBe(a);
    expect(r.get('ado')).toBe(b);
    expect(r.list()).toEqual([a, b]);
  });

  it('returns a list that cannot change the registry', () => {
    const r = make();
    r.register(ext('github'));
    (r.list() as Ext[]).push(ext('rogue'));
    expect(r.list()).toHaveLength(1);
  });

  it('rejects a duplicate id and names it', () => {
    const r = make();
    r.register(ext('github'));
    expect(codeOf(() => r.register(ext('github')))).toBe('duplicate-id');
    expect(() => r.register(ext('github'))).toThrow(/github/);
    expect(r.list()).toHaveLength(1);
  });

  it('rejects an extension written for another contract', () => {
    const r = make();
    const wrong = { ...ext('x'), contract: 'review-engine' } as unknown as Ext;
    expect(codeOf(() => r.register(wrong))).toBe('wrong-contract');
    expect(() => r.register(wrong)).toThrow(/review-engine.*source-connector/);
  });

  it('rejects a different major version, older or newer', () => {
    const r = make();
    expect(codeOf(() => r.register(ext('old', '0.9.0')))).toBe('incompatible-major');
    expect(codeOf(() => r.register(ext('new', '2.0.0')))).toBe('incompatible-major');
    expect(() => r.register(ext('new', '2.0.0'))).toThrow(/2\.0\.0.*1\.2\.3/);
    expect(r.list()).toEqual([]);
  });

  it('rejects a minor newer than the host, accepts equal, older and any patch', () => {
    const r = make();
    expect(codeOf(() => r.register(ext('future', '1.3.0')))).toBe('newer-minor');
    r.register(ext('equal', '1.2.0'));
    r.register(ext('older', '1.0.0'));
    r.register(ext('patchy', '1.2.99'));
    expect(r.list().map((e) => e.id)).toEqual(['equal', 'older', 'patchy']);
  });

  it('rejects an empty id and a malformed version', () => {
    const r = make();
    expect(codeOf(() => r.register(ext('')))).toBe('invalid-id');
    for (const v of ['1', '1.2', 'v1.2.0', '1.2.x', '']) {
      expect(codeOf(() => r.register(ext('bad', v))), v).toBe('invalid-version');
    }
  });

  it('refuses a malformed host version when created', () => {
    expect(() => createRegistry({ contract: 'x', hostVersion: 'nope' })).toThrow(RegistryError);
  });
});
