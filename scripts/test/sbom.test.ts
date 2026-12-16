import { fileURLToPath } from 'node:url';
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import type { Lockfile } from '../check-licences.js';
import { buildSbom, type LockfileWithRoot } from '../sbom.js';

const lock: LockfileWithRoot = {
  packages: {
    '': { name: 'prdash', version: '1.2.3', dependencies: { a: '^1' } },
    'node_modules/a': { version: '1.0.0', license: 'MIT', integrity: 'sha512-AAECAw==', resolved: 'https://registry.npmjs.org/a/-/a-1.0.0.tgz', dependencies: { '@s/b': '^2' } },
    'node_modules/@s/b': { version: '2.1.0', license: 'Apache-2.0', dev: true },
    'node_modules/a/node_modules/c': { version: '0.1.0', license: '(MIT OR GPL-3.0)' },
    'node_modules/@prdash/core': { link: true, resolved: 'packages/core' },
  },
} as unknown as LockfileWithRoot;

describe('buildSbom: CycloneDX 1.5 from the lockfile', () => {
  const sbom = buildSbom(lock, { serialNumber: 'urn:uuid:00000000-0000-4000-8000-000000000000', timestamp: '2026-12-16T00:00:00.000Z' });

  it('names the format, the application and the generator', () => {
    expect(sbom).toMatchObject({ bomFormat: 'CycloneDX', specVersion: '1.5', version: 1, serialNumber: 'urn:uuid:00000000-0000-4000-8000-000000000000' });
    expect(sbom.metadata.component).toMatchObject({ type: 'application', name: 'prdash', version: '1.2.3' });
    expect(sbom.metadata.tools.components[0]).toMatchObject({ name: 'scripts/sbom.ts' });
  });

  it('lists each package once with a purl, licence, hash and scope; skips our own workspaces', () => {
    expect(sbom.components.map((c) => c['bom-ref'])).toEqual(['pkg:npm/%40s/b@2.1.0', 'pkg:npm/a@1.0.0', 'pkg:npm/c@0.1.0']);
    const a = sbom.components.find((c) => c.name === 'a');
    expect(a).toMatchObject({ type: 'library', purl: 'pkg:npm/a@1.0.0', scope: 'required', licenses: [{ expression: 'MIT' }], hashes: [{ alg: 'SHA-512', content: '00010203' }] });
    const b = sbom.components.find((c) => c.name === 'b');
    expect(b).toMatchObject({ group: '@s', purl: 'pkg:npm/%40s/b@2.1.0', scope: 'optional', properties: [{ name: 'cdx:npm:package:development', value: 'true' }] });
    expect(sbom.components.find((c) => c.name === 'c')?.licenses).toEqual([{ expression: '(MIT OR GPL-3.0)' }]);
  });

  it('records which package depends on which', () => {
    expect(sbom.dependencies.find((d) => d.ref === 'pkg:npm/a@1.0.0')?.dependsOn).toEqual(['pkg:npm/%40s/b@2.1.0']);
    expect(sbom.dependencies.find((d) => d.ref === 'pkg:npm/prdash@1.2.3')?.dependsOn).toEqual(['pkg:npm/a@1.0.0']);
  });

  it('is the same bytes for the same lockfile', () => {
    const again = buildSbom(lock, { serialNumber: 'urn:uuid:00000000-0000-4000-8000-000000000000', timestamp: '2026-12-16T00:00:00.000Z' });
    expect(JSON.stringify(again)).toBe(JSON.stringify(sbom));
  });
});

describe('this repository', () => {
  it('builds an SBOM with a component for every dependency in the lockfile', () => {
    const root = fileURLToPath(new URL('../../', import.meta.url));
    const real = JSON.parse(readFileSync(`${root}package-lock.json`, 'utf8')) as Lockfile;
    const sbom = buildSbom(real as LockfileWithRoot);
    const n = Object.entries(real.packages).filter(([k, p]) => k.includes('node_modules/') && p.link !== true).length;
    expect(sbom.components.length).toBeGreaterThan(300);
    expect(new Set(sbom.components.map((c) => c['bom-ref'])).size).toBe(sbom.components.length);
    expect(sbom.components.length).toBeLessThanOrEqual(n);
  });
});
