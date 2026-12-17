import { readFileSync, readdirSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { beforeFirstRelease, checkContract, classify, contractFiles, extractApi, parseReport, requiredBump } from '../check-contracts.js';

// AC-F00-2.4: when a contract changes incompatibly and its version is not bumped, CI fails. The shape of each contract
// file is committed as a baseline (packages/contracts/api/<name>.api.md); a change is breaking, additive or neither,
// and the version must move to match: major for breaking, minor for additive.

const base = `
export const THING_CONTRACT_VERSION = '1.2.0';
/** Docs do not matter. */
export type Mode = 'a' | 'b';
export interface Thing {
  readonly id: string;
  size: number;
  label?: string;
  run(input: string): Promise<void>;
}
export function make(id: string): Thing;
`;

const api = (src: string) => extractApi(src, 'thing.ts');
const withVersion = (src: string, v: string) => src.replace("'1.2.0'", `'${v}'`);

describe('extractApi @AC-F00-2.4', () => {
  it('reads the version constants and every exported declaration, ignoring comments and layout', () => {
    const a = api(base);
    expect(a.versions).toEqual({ THING_CONTRACT_VERSION: '1.2.0' });
    expect(a.declarations.map((d) => d.name)).toEqual(['THING_CONTRACT_VERSION', 'Mode', 'Thing', 'make']);
    const reformatted = api(base.replace(/\n\s+/g, '\n    ').replace('/** Docs do not matter. */', '// something else entirely'));
    expect(reformatted.report).toBe(a.report);
  });

  it('keeps unexported declare statements, which exported types can depend on', () => {
    const a = api(`declare const brand: unique symbol;\nexport type Brand = typeof brand;\nexport const X_CONTRACT_VERSION = '1.0.0';`);
    expect(a.declarations.map((d) => d.name)).toEqual(['brand', 'Brand', 'X_CONTRACT_VERSION']);
  });

  it('reads re-exports and several declarators', () => {
    const a = api(`export type { A, B } from './other.js';\nexport const P = 1, Q = 2;`);
    expect(a.declarations.map((d) => d.name)).toEqual(["export type { A, B } from './other.js'", 'P', 'Q']);
  });

  it('round-trips through the report file', () => {
    const a = api(base);
    const back = parseReport(a.report);
    expect(back.report).toBe(a.report);
    expect(back.versions).toEqual(a.versions);
  });
});

describe('classify: what kind of change is it @AC-F00-2.4', () => {
  const kind = (cur: string) => classify(api(base).declarations, api(cur).declarations);

  it('sees no change in a comment, whitespace or the version constant', () => {
    expect(kind(withVersion(base, '1.9.0'))).toEqual({ breaking: [], additive: [] });
    expect(kind(base.replace('Docs do not matter.', 'Docs changed.'))).toEqual({ breaking: [], additive: [] });
  });

  it('calls a new export, or a new optional member, additive', () => {
    expect(kind(`${base}\nexport interface Extra { x: number }`).additive).toEqual(['added Extra']);
    expect(kind(base.replace('label?: string;', 'label?: string;\n  note?: string;')).additive).toEqual(['added optional member Thing.note']);
    expect(kind(base.replace('label?: string;', 'label?: string;\n  note?: string;')).breaking).toEqual([]);
  });

  it('calls everything else breaking, and says what', () => {
    expect(kind(base.replace('size: number;', '')).breaking).toEqual(['removed member Thing.size']);
    expect(kind(base.replace('size: number;', 'size: string;')).breaking).toEqual(['changed member Thing.size']);
    expect(kind(base.replace('label?: string;', 'label: string;')).breaking).toEqual(['changed member Thing.label']);
    expect(kind(base.replace('label?: string;', 'label?: string;\n  note: string;')).breaking).toEqual(['added required member Thing.note']);
    expect(kind(base.replace('readonly id', 'id')).breaking).toEqual(['changed member Thing.id']);
    expect(kind(base.replace("'a' | 'b'", "'a'")).breaking).toEqual(['changed Mode']);
    expect(kind(base.replace("'a' | 'b'", "'a' | 'b' | 'c'")).breaking).toEqual(['changed Mode']);
    expect(kind(base.replace('export function make(id: string): Thing;', '')).breaking).toEqual(['removed make']);
    expect(kind(base.replace('export interface Thing {', 'export interface Thing extends Base {')).breaking).toEqual(['changed Thing (heritage)']);
  });
});

describe('requiredBump and checkContract @AC-F00-2.4', () => {
  it('needs major for a break, minor for an addition, nothing otherwise', () => {
    expect(requiredBump({ breaking: ['x'], additive: [] })).toBe('major');
    expect(requiredBump({ breaking: ['x'], additive: ['y'] })).toBe('major');
    expect(requiredBump({ breaking: [], additive: ['y'] })).toBe('minor');
    expect(requiredBump({ breaking: [], additive: [] })).toBe('none');
  });

  const check = (cur: string) => checkContract('thing', api(base), api(cur));
  const broken = base.replace('size: number;', 'size: string;');

  it('passes an unchanged contract, and a version bump with nothing else', () => {
    expect(check(base)).toEqual([]);
    expect(check(withVersion(base, '1.3.0'))).toEqual([]);
    expect(check(withVersion(base, '1.2.1'))).toEqual([]);
  });

  it('fails a breaking change without a major bump, naming the contract, the change and the fix', () => {
    const [problem] = check(broken);
    expect(problem).toContain('thing');
    expect(problem).toContain('changed member Thing.size');
    expect(problem).toContain('breaking');
    expect(problem).toContain('major');
    expect(problem).toMatch(/THING_CONTRACT_VERSION 1\.2\.0/);
    expect(check(withVersion(broken, '1.3.0'))).toHaveLength(1); // a minor bump is not enough
    expect(check(withVersion(broken, '1.2.1'))).toHaveLength(1);
    expect(check(withVersion(broken, '2.0.0'))).toEqual([]);
    expect(check(withVersion(broken, '3.0.0'))).toEqual([]);
  });

  it('fails an additive change without a minor bump', () => {
    const added = `${base}\nexport interface Extra { x: number }`;
    expect(check(added)[0]).toMatch(/additive.*minor/);
    expect(check(withVersion(added, '1.2.1'))).toHaveLength(1);
    expect(check(withVersion(added, '1.3.0'))).toEqual([]);
    expect(check(withVersion(added, '2.0.0'))).toEqual([]);
  });

  it('fails a version that went backwards, or a contract with no version', () => {
    expect(check(withVersion(base, '1.1.0'))[0]).toMatch(/went backwards/);
    expect(check(base.replace(/export const THING_CONTRACT_VERSION.*\n/, ''))[0]).toMatch(/no version constant/);
  });

  it('with two version constants, one properly bumped is enough', () => {
    const two = (a: string, b: string) => `export const A_CONTRACT_VERSION = '${a}';\nexport const B_CONTRACT_VERSION = '${b}';\nexport interface T { x: number }`;
    const cur = `export const A_CONTRACT_VERSION = '1.0.0';\nexport const B_CONTRACT_VERSION = '2.0.0';\nexport interface T { x: string }`;
    expect(checkContract('two', api(two('1.0.0', '1.0.0')), api(cur))).toEqual([]);
    expect(checkContract('two', api(two('1.0.0', '1.0.0')), api(cur.replace('2.0.0', '1.0.0')))).toHaveLength(1);
  });

  it('has nothing to compare for a contract new in this change', () => {
    expect(checkContract('thing', undefined, api(base))).toEqual([]);
  });
});

describe('before v0.1 @AC-F00-2.4', () => {
  const broken = base.replace('size: number;', 'size: string;');
  const asSchema = (s: string) => s.replace('THING_CONTRACT_VERSION', 'THING_SCHEMA_VERSION');

  it('is every version below 0.1.0', () => {
    expect(['0.0.0', '0.0.9', '0.1.0', '1.0.0'].map(beforeFirstRelease)).toEqual([true, true, false, false]);
  });

  it('lets a code contract change without a bump, breaking or additive, but never go backwards', () => {
    expect(checkContract('thing', api(base), api(broken), true)).toEqual([]);
    expect(checkContract('thing', api(base), api(`${base}\nexport interface Extra { x: number }`), true)).toEqual([]);
    expect(checkContract('thing', api(base), api(withVersion(base, '1.1.0')), true)[0]).toMatch(/went backwards/);
  });

  it('still fails a data schema that changes without a bump, and one renamed to escape the rule', () => {
    expect(checkContract('thing', api(asSchema(base)), api(asSchema(broken)), true)).toHaveLength(1);
    expect(checkContract('thing', api(asSchema(base)), api(broken), true)).toHaveLength(1);
  });
});

describe('this repository @AC-F00-2.4', () => {
  const root = fileURLToPath(new URL('../../', import.meta.url));
  const files = contractFiles(root);

  it('lists the contract files and not the kits or the barrel', () => {
    expect(files).toContain('activity');
    expect(files).toContain('settings');
    expect(files).not.toContain('index');
    expect(files.some((f) => f.endsWith('.kit'))).toBe(false);
    expect(files).not.toContain('kit-support');
  });

  it('commits a baseline for every contract, and it matches the source', () => {
    const reports = readdirSync(join(root, 'packages/contracts/api')).filter((f) => f.endsWith('.api.md')).map((f) => f.replace('.api.md', ''));
    expect(reports.sort()).toEqual([...files].sort());
    for (const f of files) {
      const cur = extractApi(readFileSync(join(root, `packages/contracts/src/${f}.ts`), 'utf8'), `${f}.ts`);
      const committed = readFileSync(join(root, `packages/contracts/api/${f}.api.md`), 'utf8');
      expect(parseReport(committed).report, `${f}: run npm run contracts:update`).toBe(cur.report);
    }
  });

  it('every contract file has a version constant', () => {
    for (const f of files) {
      const cur = extractApi(readFileSync(join(root, `packages/contracts/src/${f}.ts`), 'utf8'), `${f}.ts`);
      expect(Object.keys(cur.versions).length, f).toBeGreaterThan(0);
    }
  });
});
