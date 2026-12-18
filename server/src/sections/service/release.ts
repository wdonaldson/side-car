import { execFile } from 'node:child_process';
import { createHash } from 'node:crypto';
import { chmodSync, copyFileSync, cpSync, existsSync, mkdirSync, readFileSync, readdirSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { builtinModules } from 'node:module';
import { join, relative } from 'node:path';
import { promisify } from 'node:util';
import { build, type Plugin } from 'esbuild';
import { readBuiltinPack } from '../criteria/index.js';
import { parseSemver } from './version-guard.js';

/**
 * The release build (ADR-0020): `npm run release` turns the checkout into one installable, versioned tarball.
 *
 * The server is bundled with esbuild into plain JavaScript, so a release needs no tsx and no build step on the user's
 * machine. The repo's own workspaces (`@prdash/*`) are bundled in; every other import stays an import, becomes a
 * dependency of the package at the version the repo declares, and npm installs it (better-sqlite3 is native, so it
 * must be installed for the user's platform, not bundled).
 *
 * The package keeps the checkout's layout (`server/src/bin/*.js`, `web/dist`, `ecosystem.config.cjs`), so the
 * relative paths the launcher, the service and the PM2 file already use resolve the same way in both.
 */

export interface ReleaseOptions {
  repoRoot: string;
  /** The built web shell (`web/dist`), copied into the package as `web/dist`. */
  webDist: string;
  /** Where the staged package and the tarball go. Emptied first. */
  outDir: string;
  /** False stages the package without running `npm pack`. */
  pack?: boolean;
}

export interface ReleaseResult {
  version: string;
  /** The package as `npm pack` will read it. */
  stageDir: string;
  /** `<outDir>/prdash-<version>.tgz`. */
  tarball: string;
  /** What the tarball holds, relative to the package root. */
  files: string[];
}

const ENTRIES = ['prdash', 'service', 'worker'] as const;
const run = promisify(execFile);
const builtins = new Set([...builtinModules, ...builtinModules.map((m) => `node:${m}`)]);

const readJson = (path: string): Record<string, unknown> => JSON.parse(readFileSync(path, 'utf8')) as Record<string, unknown>;
const sha256 = (path: string): string => createHash('sha256').update(readFileSync(path)).digest('hex');

/** Every npm package an import specifier can name: `fastify/foo` is `fastify`, `@scope/pkg/foo` is `@scope/pkg`. */
function packageName(specifier: string): string {
  const parts = specifier.split('/');
  return specifier.startsWith('@') ? parts.slice(0, 2).join('/') : (parts[0] as string);
}

/** Leaves every bare import except the repo's own workspaces as an import. */
const keepPackagesExternal: Plugin = {
  name: 'keep-packages-external',
  setup(b) {
    b.onResolve({ filter: /^[^./]/ }, (args) => (args.path.startsWith('@prdash/') || args.kind === 'entry-point' ? undefined : { path: args.path, external: true }));
  },
};

function declaredRanges(repoRoot: string): Map<string, string> {
  const ranges = new Map<string, string>();
  const dirs = [join(repoRoot, 'server'), ...['core', 'contracts', 'shared'].map((p) => join(repoRoot, 'packages', p))];
  for (const dir of dirs) {
    const file = join(dir, 'package.json');
    if (!existsSync(file)) continue;
    const deps = (readJson(file)['dependencies'] ?? {}) as Record<string, string>;
    for (const [name, range] of Object.entries(deps)) if (!name.startsWith('@prdash/') && !ranges.has(name)) ranges.set(name, range);
  }
  return ranges;
}

function listFiles(root: string, dir = root): string[] {
  return readdirSync(dir, { withFileTypes: true }).flatMap((e) => (e.isDirectory() ? listFiles(root, join(dir, e.name)) : [relative(root, join(dir, e.name)).split('\\').join('/')]));
}

export async function buildRelease(opts: ReleaseOptions): Promise<ReleaseResult> {
  const rootPkg = readJson(join(opts.repoRoot, 'package.json'));
  const serverPkg = readJson(join(opts.repoRoot, 'server', 'package.json'));
  const version = String(serverPkg['version']);
  if (parseSemver(version) === undefined) throw new Error(`The version ${version} in server/package.json is not semver (major.minor.patch, for example 0.1.0).`);
  if (rootPkg['version'] !== version) throw new Error(`The root package.json says ${String(rootPkg['version'])} and server/package.json says ${version}. Set both to the same semver before a release.`);
  if (!existsSync(join(opts.webDist, 'index.html'))) throw new Error(`There is no built web shell in ${opts.webDist}. Run \`npm run build\` first.`);

  const stageDir = join(opts.outDir, 'package');
  rmSync(opts.outDir, { recursive: true, force: true });
  mkdirSync(join(stageDir, 'server', 'src', 'bin'), { recursive: true });

  // Three entry points, bundled separately, so each file sits where the checkout's source does.
  const result = await build({
    absWorkingDir: opts.repoRoot,
    entryPoints: Object.fromEntries(ENTRIES.map((name) => [join('server', 'src', 'bin', name), join('server', 'src', 'bin', `${name}.ts`)])),
    outdir: stageDir,
    bundle: true,
    platform: 'node',
    format: 'esm',
    target: 'node22',
    metafile: true,
    logLevel: 'silent',
    plugins: [keepPackagesExternal],
  });

  const ranges = declaredRanges(opts.repoRoot);
  const used = new Set<string>();
  for (const output of Object.values(result.metafile.outputs)) {
    for (const imp of output.imports) if (imp.external && !builtins.has(imp.path)) used.add(packageName(imp.path));
  }
  const dependencies: Record<string, string> = {};
  for (const name of [...used].sort()) {
    const range = ranges.get(name);
    if (range === undefined) throw new Error(`The release imports ${name}, which no package.json in server/ or packages/ declares as a dependency. Add it where it is used.`);
    dependencies[name] = range;
  }

  const launcher = join(stageDir, 'server', 'src', 'bin', 'prdash.js');
  writeFileSync(launcher, `#!/usr/bin/env node\n${readFileSync(launcher, 'utf8')}`);
  chmodSync(launcher, 0o755);

  copyFileSync(join(opts.repoRoot, 'ecosystem.config.cjs'), join(stageDir, 'ecosystem.config.cjs'));
  copyFileSync(join(opts.repoRoot, 'LICENSE'), join(stageDir, 'LICENSE'));
  copyFileSync(join(opts.repoRoot, 'sections.json'), join(stageDir, 'sections.json')); // for `prdash diag`
  mkdirSync(join(stageDir, 'packs'), { recursive: true });
  // The default criteria (F17), assembled from packs/builtin/, one file per criterion (ADR-0025), into the one published file.
  writeFileSync(join(stageDir, 'packs', 'builtin.json'), `${JSON.stringify(readBuiltinPack(join(opts.repoRoot, 'packs', 'builtin.json')), null, 2)}\n`);
  copyFileSync(join(opts.repoRoot, 'packs', 'sample-pack.json'), join(stageDir, 'packs', 'sample-pack.json')); // the sample data's made-up PRs (F18, ADR-0024)
  cpSync(opts.webDist, join(stageDir, 'web', 'dist'), { recursive: true });
  writeFileSync(
    join(stageDir, 'package.json'),
    `${JSON.stringify(
      {
        name: 'prdash',
        version,
        description: rootPkg['description'],
        license: rootPkg['license'],
        type: 'module',
        bin: { prdash: 'server/src/bin/prdash.js' },
        engines: rootPkg['engines'],
        dependencies,
        files: ['server', 'web', 'packs', 'ecosystem.config.cjs', 'LICENSE', 'sections.json'],
      },
      null,
      2,
    )}\n`,
  );

  const tarball = join(opts.outDir, `prdash-${version}.tgz`);
  if (opts.pack !== false) {
    // `npm pack` reads the package's `files` and writes `prdash-<version>.tgz`; --ignore-scripts so nothing in it runs.
    const { stdout } = await run('npm', ['pack', '--ignore-scripts', '--json', '--pack-destination', opts.outDir], { cwd: stageDir, shell: process.platform === 'win32' });
    const packed = JSON.parse(stdout) as { filename: string; files: { path: string }[] }[];
    const name = packed[0]?.filename;
    if (name === undefined) throw new Error('npm pack did not report the tarball it wrote.');
    if (join(opts.outDir, name) !== tarball) renameSync(join(opts.outDir, name), tarball);
    writeFileSync(`${tarball}.sha256`, `${sha256(tarball)}  prdash-${version}.tgz\n`);
    return { version, stageDir, tarball, files: (packed[0]?.files ?? []).map((f) => f.path).sort() };
  }
  return { version, stageDir, tarball, files: listFiles(stageDir).sort() };
}
