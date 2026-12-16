/**
 * npm run sbom (#151): a CycloneDX 1.5 software bill of materials from package-lock.json, written to dist/sbom.cdx.json.
 * Each release ships it (docs/practices/dependencies-and-licences.md). A small script instead of a tool: the lockfile
 * already holds every version, licence and integrity hash, so nothing needs installing and the output is reproducible.
 * Not part of ci.
 *
 *   tsx scripts/sbom.ts [out-file]
 */
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { randomUUID } from 'node:crypto';
import { dirname, join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import type { LockPackage, Lockfile } from './check-licences.js';

interface FullPackage extends LockPackage {
  name?: string;
  integrity?: string;
  dependencies?: Record<string, string>;
  optionalDependencies?: Record<string, string>;
}
export interface LockfileWithRoot {
  packages: Record<string, FullPackage>;
}

interface Component {
  type: 'library';
  'bom-ref': string;
  name: string;
  version: string;
  purl: string;
  scope: 'required' | 'optional';
  group?: string;
  licenses?: { expression: string }[];
  hashes?: { alg: 'SHA-512' | 'SHA-256' | 'SHA-1'; content: string }[];
  properties?: { name: string; value: string }[];
}

export interface Sbom {
  bomFormat: 'CycloneDX';
  specVersion: '1.5';
  serialNumber: string;
  version: 1;
  metadata: {
    timestamp: string;
    tools: { components: { type: 'application'; name: string }[] };
    component: { type: 'application'; 'bom-ref': string; name: string; version: string };
  };
  components: Component[];
  dependencies: { ref: string; dependsOn: string[] }[];
}

const purl = (name: string, version: string): string => `pkg:npm/${name.startsWith('@') ? `%40${name.slice(1)}` : name}@${version}`;

/** `sha512-<base64>` to the hex digest CycloneDX wants. */
function hash(integrity: string | undefined): Component['hashes'] {
  const m = /^(sha512|sha256|sha1)-(.+)$/.exec(integrity ?? '');
  if (m?.[1] === undefined || m[2] === undefined) return undefined;
  const alg = m[1] === 'sha512' ? 'SHA-512' : m[1] === 'sha256' ? 'SHA-256' : 'SHA-1';
  return [{ alg, content: Buffer.from(m[2], 'base64').toString('hex') }];
}

/** Finds the entry a dependency name resolves to from `from`, the way node does: nearest node_modules upward. */
function resolve(lock: LockfileWithRoot, from: string, name: string): string | undefined {
  let base = from;
  for (;;) {
    const candidate = `${base}${base === '' ? '' : '/'}node_modules/${name}`;
    if (lock.packages[candidate] !== undefined) return candidate;
    if (base === '') return undefined;
    const at = base.lastIndexOf('/node_modules/');
    base = at < 0 ? '' : base.slice(0, at);
  }
}

export function buildSbom(lock: LockfileWithRoot, opts: { serialNumber?: string; timestamp?: string } = {}): Sbom {
  const root = lock.packages[''] ?? {};
  const rootRef = purl(root.name ?? 'prdash', root.version ?? '0.0.0');
  const refOf = new Map<string, string>();
  const components: Component[] = [];
  for (const [path, p] of Object.entries(lock.packages)) {
    const at = path.lastIndexOf('node_modules/');
    if (path === '' || at < 0 || p.link === true) continue;
    const name = path.slice(at + 'node_modules/'.length);
    const version = p.version ?? '0.0.0';
    const ref = purl(name, version);
    if (refOf.has(path) || components.some((c) => c['bom-ref'] === ref)) {
      refOf.set(path, ref);
      continue;
    }
    refOf.set(path, ref);
    const hashes = hash(p.integrity);
    const group = name.startsWith('@') ? name.slice(0, name.indexOf('/')) : undefined;
    components.push({
      type: 'library',
      'bom-ref': ref,
      name: group === undefined ? name : name.slice(group.length + 1),
      version,
      purl: ref,
      scope: p.dev === true ? 'optional' : 'required',
      ...(group === undefined ? {} : { group }),
      ...(typeof p.license === 'string' && p.license !== '' ? { licenses: [{ expression: p.license }] } : {}),
      ...(hashes === undefined ? {} : { hashes }),
      ...(p.dev === true ? { properties: [{ name: 'cdx:npm:package:development', value: 'true' }] } : {}),
    });
  }
  components.sort((x, y) => x['bom-ref'].localeCompare(y['bom-ref']));

  const edges = (from: string, p: FullPackage): string[] => {
    const names = Object.keys({ ...p.dependencies, ...p.optionalDependencies });
    const refs = names.flatMap((n) => {
      const target = resolve(lock, from, n);
      const ref = target === undefined ? undefined : refOf.get(target);
      return ref === undefined ? [] : [ref];
    });
    return [...new Set(refs)].sort();
  };
  // The root and our own workspaces (server, web, packages/*) are one application: their dependencies are the application's.
  const allRootDeps: Record<string, string> = {};
  for (const [path, p] of Object.entries(lock.packages)) {
    if (path.includes('node_modules/')) continue;
    Object.assign(allRootDeps, p.dependencies, (p as { devDependencies?: Record<string, string> }).devDependencies);
  }
  const dependencies = [
    { ref: rootRef, dependsOn: edges('', { dependencies: allRootDeps }) },
    ...Object.entries(lock.packages)
      .filter(([path, p]) => path !== '' && path.includes('node_modules/') && p.link !== true && refOf.has(path))
      .map(([path, p]) => ({ ref: refOf.get(path) as string, dependsOn: edges(path, p) })),
  ];
  const seen = new Set<string>();
  const unique = dependencies.filter((d) => (seen.has(d.ref) ? false : (seen.add(d.ref), true))).sort((x, y) => x.ref.localeCompare(y.ref));

  return {
    bomFormat: 'CycloneDX',
    specVersion: '1.5',
    serialNumber: opts.serialNumber ?? `urn:uuid:${randomUUID()}`,
    version: 1,
    metadata: {
      timestamp: opts.timestamp ?? new Date().toISOString(),
      tools: { components: [{ type: 'application', name: 'scripts/sbom.ts' }] },
      component: { type: 'application', 'bom-ref': rootRef, name: root.name ?? 'prdash', version: root.version ?? '0.0.0' },
    },
    components,
    dependencies: unique,
  };
}

function main(): number {
  const root = fileURLToPath(new URL('..', import.meta.url));
  const lock = JSON.parse(readFileSync(join(root, 'package-lock.json'), 'utf8')) as Lockfile as LockfileWithRoot;
  const out = process.argv[2] ?? join(root, 'dist', 'sbom.cdx.json');
  const sbom = buildSbom(lock);
  mkdirSync(dirname(out), { recursive: true });
  writeFileSync(out, `${JSON.stringify(sbom, null, 2)}\n`);
  process.stdout.write(`sbom: ${sbom.components.length} components written to ${out}\n`);
  return 0;
}

if (process.argv[1] !== undefined && import.meta.url === pathToFileURL(process.argv[1]).href) process.exitCode = main();
