import { fileURLToPath } from 'node:url';
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { checkLicences, classify, licenceOf, packagesOf, type Lockfile } from '../check-licences.js';

const lock = (packages: Record<string, Record<string, unknown>>): Lockfile => ({ packages: { '': { name: 'root' }, ...packages } }) as Lockfile;
const pkg = (license: string | undefined, extra: Record<string, unknown> = {}): Record<string, unknown> => ({ version: '1.0.0', ...(license === undefined ? {} : { license }), ...extra });

describe('classify (the policy in docs/practices/dependencies-and-licences.md) @AC-F00-5.1', () => {
  it.each(['MIT', 'ISC', 'BSD-2-Clause', 'BSD-3-Clause', 'Apache-2.0', '0BSD', 'CC0-1.0', 'Unlicense', 'BlueOak-1.0.0', 'Python-2.0'])('allows %s', (id) => {
    expect(classify(id, { name: 'x', dev: false })).toBe('allowed');
  });

  it('allows MPL-2.0 and CC-BY-4.0 with a note', () => {
    expect(classify('MPL-2.0', { name: 'x', dev: false })).toBe('note');
    expect(classify('CC-BY-4.0', { name: 'x', dev: false })).toBe('note');
  });

  it.each(['GPL-3.0', 'GPL-2.0-only', 'AGPL-3.0', 'LGPL-3.0-or-later', 'SSPL-1.0', 'BUSL-1.1', 'Commons-Clause', 'UNLICENSED', 'SEE LICENSE IN LICENSE.txt', 'Proprietary'])('refuses %s', (id) => {
    expect(classify(id, { name: 'x', dev: false })).toBe('denied');
  });

  it('allows AGPL only for PM2 and its own packages, not for any other package', () => {
    expect(classify('AGPL-3.0', { name: 'pm2', dev: false })).toBe('note');
    expect(classify('AGPL-3.0-only', { name: '@pm2/io', dev: false })).toBe('note');
    expect(classify('AGPL-3.0', { name: 'pm2-extras', dev: false })).toBe('denied');
    expect(classify('GPL-3.0', { name: 'pm2', dev: false })).toBe('denied');
  });

  it('allows MIT-0 and PSF-2.0 for development-only packages, never in production', () => {
    expect(classify('MIT-0', { name: 'x', dev: true })).toBe('note');
    expect(classify('PSF-2.0', { name: 'x', dev: true })).toBe('note');
    expect(classify('MIT-0', { name: 'x', dev: false })).toBe('denied');
  });

  it('reads SPDX expressions: OR takes the best option, AND the worst, WITH is ignored', () => {
    const c = (e: string): string => classify(e, { name: 'x', dev: false });
    expect(c('(MIT OR GPL-3.0)')).toBe('allowed');
    expect(c('MIT AND GPL-3.0')).toBe('denied');
    expect(c('(MIT AND Apache-2.0)')).toBe('allowed');
    expect(c('(GPL-2.0 OR MPL-2.0)')).toBe('note');
    expect(c('Apache-2.0 WITH LLVM-exception')).toBe('allowed');
    expect(c('(BSD-3-Clause OR GPL-2.0) AND MIT')).toBe('allowed');
  });

  it('treats a missing or odd licence as unknown, which is not allowed', () => {
    expect(classify(undefined, { name: 'x', dev: false })).toBe('denied');
    expect(classify('', { name: 'x', dev: false })).toBe('denied');
    expect(classify('(MIT', { name: 'x', dev: false })).toBe('denied');
  });
});

describe('old-style licence fields @AC-F00-5.1', () => {
  it('reads an array of licences as alternatives', () => {
    expect(licenceOf([{ type: 'Public Domain' }, { type: 'MIT' }])).toBe('(Public-Domain OR MIT)');
    expect(licenceOf({ type: 'MIT' })).toBe('MIT');
    expect(licenceOf([])).toBeUndefined();
    expect(licenceOf(42)).toBeUndefined();
  });

  it('allows a dual licence with an allowed side, and refuses one without', () => {
    const res = checkLicences(lock({ 'node_modules/tv4': pkg(undefined, { licenses: [{ type: 'Public Domain' }, { type: 'MIT' }] }), 'node_modules/bad': pkg(undefined, { licenses: [{ type: 'GPL-3.0' }] }) }));
    expect(res.problems).toEqual(['bad@1.0.0 (production): GPL-3.0 is not allowed.']);
  });

  it('reads Apache-2 as Apache-2.0', () => {
    expect(classify('Apache-2', { name: 'x', dev: false })).toBe('allowed');
  });
});

describe('checkLicences @AC-F00-5.1', () => {
  it('names the package, its licence and whether it ships, when a licence is not allowed', () => {
    const { problems } = checkLicences(lock({ 'node_modules/left-pad': pkg('GPL-3.0'), 'node_modules/ok': pkg('MIT'), 'node_modules/dev-thing': pkg('SSPL-1.0', { dev: true }) }));
    expect(problems).toEqual([
      'left-pad@1.0.0 (production): GPL-3.0 is not allowed.',
      'dev-thing@1.0.0 (development): SSPL-1.0 is not allowed.',
    ]);
  });

  it('names a package with no licence as unknown', () => {
    expect(checkLicences(lock({ 'node_modules/mystery': pkg(undefined) })).problems).toEqual(['mystery@1.0.0 (production): no licence is declared (unknown is not allowed).']);
  });

  it('uses the licence from the package folder when the lockfile has none', () => {
    const res = checkLicences(lock({ 'node_modules/a': pkg(undefined), 'node_modules/b': pkg(undefined) }), (path) => (path === 'node_modules/a' ? 'MIT' : undefined));
    expect(res.problems).toEqual(['b@1.0.0 (production): no licence is declared (unknown is not allowed).']);
  });

  it('lists every package that is allowed with a note, and counts the rest', () => {
    const res = checkLicences(
      lock({
        'node_modules/pm2': pkg('AGPL-3.0'),
        'node_modules/@pm2/io': pkg('AGPL-3.0'),
        'node_modules/lightningcss': pkg('MPL-2.0', { dev: true }),
        'node_modules/argparse': pkg('PSF-2.0', { dev: true }),
        'node_modules/a': pkg('MIT'),
        'node_modules/b': pkg('MIT', { dev: true }),
        'node_modules/c': pkg('ISC'),
      }),
    );
    expect(res.problems).toEqual([]);
    expect(res.notes).toEqual([
      '@pm2/io@1.0.0 (production): AGPL-3.0',
      'argparse@1.0.0 (development): PSF-2.0',
      'lightningcss@1.0.0 (development): MPL-2.0',
      'pm2@1.0.0 (production): AGPL-3.0',
    ]);
    expect(res.counts).toEqual({ production: 4, development: 3, byLicence: { 'AGPL-3.0': 2, 'PSF-2.0': 1, 'MPL-2.0': 1, MIT: 2, ISC: 1 } });
  });

  it('skips the workspace packages and links, which are ours', () => {
    const res = checkLicences(lock({ server: { version: '0.0.0' }, 'node_modules/@prdash/core': { link: true, resolved: 'packages/core' }, 'packages/core': {} }));
    expect(res.problems).toEqual([]);
    expect(res.counts.production + res.counts.development).toBe(0);
  });

  it('reads nested packages by their own name', () => {
    const list = packagesOf(lock({ 'node_modules/a/node_modules/@scope/b': pkg('MIT') }));
    expect(list.map((p) => p.name)).toEqual(['@scope/b']);
  });
});

describe('this repository', () => {
  it('has only licences the policy allows', () => {
    const root = fileURLToPath(new URL('../../', import.meta.url));
    const res = checkLicences(JSON.parse(readFileSync(`${root}package-lock.json`, 'utf8')) as Lockfile);
    expect(res.problems).toEqual([]);
  });
});
