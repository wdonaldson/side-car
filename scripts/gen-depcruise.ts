/**
 * gen:depcruise (AC-F00-5.1). Generates .dependency-cruiser.cjs from sections.json (ADR-0007) so the dependency rule
 * is checked by the machine, not remembered:
 *   - each section may import only the sections it lists in `dependsOn` (tiers point down; same-tier edges are listed);
 *   - cross-section imports go through the other section's index.ts;
 *   - web imports only @prdash/shared (and, through `dependsOn`, the web `ui` section); server code never imports web;
 *   - capabilities are confined: pino to core, SQLite to storage, child processes to workspace, agent-runner and
 *     service, pm2 to the launcher;
 *   - no import cycles.
 * A violation names the importing file, the imported file and the rule. Run `npm run gen:depcruise` after a change to
 * sections.json; `check:deps` fails when the committed file differs.
 *
 * Not here: "only `actions` may use ConnectorWrites". Dependency-cruiser sees files, not symbols, and connector
 * implementations must name the type; the symbol-level rule is in eslint.config.js (no-restricted-syntax on `.writes`).
 */
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { fileURLToPath, pathToFileURL } from 'node:url';
import type { Manifest, Section } from './check-sections.js';

export interface Rule {
  name: string;
  comment: string;
  severity: 'error';
  from: { path?: string | string[]; pathNot?: string | string[] };
  to: { path?: string | string[]; pathNot?: string | string[]; dependencyTypes?: string[]; circular?: boolean };
}

export interface Config {
  forbidden: Rule[];
  options: Record<string, unknown>;
}

const OUTPUT = '.dependency-cruiser.cjs';
const escape = (path: string): string => path.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
const isE2e = (p: string): boolean => p === 'e2e' || p.startsWith('e2e/');
/** The regex for everything under a section path. */
const under = (p: string): string => `^${escape(p)}/`;
const sourcePaths = (s: Section): string[] => s.paths.filter((p) => !isE2e(p));

export function buildConfig(manifest: Manifest): Config {
  const byId = new Map(manifest.sections.map((s) => [s.id, s]));
  const forbidden: Rule[] = [];

  for (const s of manifest.sections) {
    const allowed = new Set<string>([s.id, ...s.dependsOn]);
    const others = manifest.sections.filter((o) => !allowed.has(o.id)).flatMap(sourcePaths);
    if (others.length === 0 || sourcePaths(s).length === 0) continue;
    const named = s.dependsOn.filter((d) => byId.has(d));
    forbidden.push({
      name: `section-${s.id}-dependencies`,
      comment: `${s.id} (tier ${String(s.tier)}) may import only itself and ${named.length === 0 ? 'no other section' : named.join(', ')} (sections.json dependsOn). Fix: import through a lower section's index.ts, move the code, or add the edge to sections.json, docs/architecture.md and ADR-0007.`,
      severity: 'error',
      from: { path: sourcePaths(s).map(under) },
      to: { path: others.map(under).join('|') },
    });
  }

  forbidden.push(
    {
      name: 'cross-section-imports-go-through-index',
      comment: "Import another section only through its index.ts (ADR-0007 rule 2). Fix: export what you need from that section's index.ts.",
      severity: 'error',
      from: { path: '^((?:server|web)/src/sections)/([^/]+)/' },
      to: { path: '^((?:server|web)/src/sections)/[^/]+/.+', pathNot: ['^$1/$2/', '^(?:server|web)/src/sections/[^/]+/index\\.tsx?$'] },
    },
    {
      name: 'server-never-imports-web',
      comment: 'Server code never imports the web (ADR-0007, ADR-0023): a section that lists the web `ui` section in dependsOn does so for its web folder only. Fix: put what both need in packages/shared.',
      severity: 'error',
      from: { path: '^server/' },
      to: { path: '^web/' },
    },
    {
      name: 'server-production-never-imports-mocks',
      comment: 'The mocks are development dependencies and are never in the production path (ADR-0022, ADR-0024): sample data is a committed pack built from them by scripts/build-sample-pack.ts, not the mocks. Only tests, the dev entry points under server/src/bin the baseline report, registrations.ts and registration/engine-mock.registration.ts (which imports the mock engine lazily, only when PRDASH_ENGINE=mock) may import them. Fix: read the committed pack, or move the code to a test or a script.',
      severity: 'error',
      from: { path: '^server/src/', pathNot: ['(^|/)test/', '^server/src/bin/', '^server/src/baseline\\.ts$', '^server/src/registrations\\.ts$', '^server/src/registration/engine-mock\\.registration\\.ts$'] },
      to: { path: '^mocks/|(^|/)node_modules/@prdash/mock-' },
    },
    {
      name: 'web-imports-shared-only',
      comment: 'The web imports only @prdash/shared (ADR-0007 rule 5, ADR-0012): never the server, core, contracts or a mock. Fix: put the type or schema in packages/shared.',
      severity: 'error',
      from: { path: '^web/src/' },
      to: { path: '^(server|mocks|scripts|e2e)/|^packages/(core|contracts)/' },
    },
    {
      name: 'only-core-imports-pino',
      comment: 'pino is wrapped by the logger in packages/core (ADR-0017). Fix: import the logger from @prdash/core.',
      severity: 'error',
      from: { pathNot: '^packages/core/' },
      to: { path: '(^|/)node_modules/pino/', dependencyTypes: ['npm', 'npm-dev', 'npm-optional', 'npm-peer', 'npm-no-pkg', 'npm-unknown'] },
    },
    {
      name: 'sqlite-only-in-storage',
      comment: 'Only the storage section touches SQLite (ADR-0010). Fix: add a repository to storage and call its port.',
      severity: 'error',
      from: { path: '^(server|packages|web)/', pathNot: '^server/src/sections/storage/' },
      to: { path: '^(node:sqlite|sqlite|better-sqlite3)$|(^|/)node_modules/better-sqlite3/' },
    },
    {
      name: 'processes-only-in-workspace-and-engines',
      comment: 'Only workspace, agent-runner and service start processes, and credentials in one file for its token tools (ADR-0003, ADR-0016, ADR-0005). Fix: ask workspace to run it.',
      severity: 'error',
      from: { path: '^server/src/', pathNot: ['^server/src/sections/(workspace|agent-runner|service)/', '^server/src/sections/credentials/adapters/run-tool\\.ts$', '^server/src/bin/', '(^|/)test/'] },
      to: { path: '^(node:)?child_process$' },
    },
    {
      name: 'pm2-only-in-the-launcher',
      comment: 'pm2 is used by the launcher only (ADR-0008). Fix: ask service to manage the process.',
      severity: 'error',
      from: { pathNot: '^server/src/bin/' },
      to: { path: '(^|/)node_modules/pm2/' },
    },
    {
      name: 'test-helpers-only-in-tests',
      comment: 'The test helpers of packages/core (@prdash/core/testing) are for test files only, so they never reach what ships, as the mocks do not (ADR-0007). Fix: import it from a test, or move what you need to a runtime module.',
      severity: 'error',
      from: { pathNot: '(^|/)test/|\\.test\\.tsx?$|^packages/core/src/testing\\.ts$' },
      to: { path: '^packages/core/src/testing\\.ts$' },
    },
    {
      name: 'no-circular',
      comment: 'No import cycles. Fix: move the shared part to a lower module and import it from both.',
      severity: 'error',
      from: {},
      to: { circular: true },
    },
  );

  return {
    forbidden,
    options: {
      doNotFollow: { path: 'node_modules' },
      exclude: { path: '(^|/)(dist|coverage|test-results|playwright-report)/' },
      tsConfig: { fileName: 'tsconfig.base.json' },
      enhancedResolveOptions: {
        exportsFields: ['exports'],
        conditionNames: ['import', 'require', 'node', 'default'],
      },
      reporterOptions: { text: { highlightFocused: false } },
    },
  };
}

export function renderConfig(manifest: Manifest): string {
  return [
    '// Generated by scripts/gen-depcruise.ts from sections.json. Do not edit: run `npm run gen:depcruise`.',
    `module.exports = ${JSON.stringify(buildConfig(manifest), null, 2)};`,
    '',
  ].join('\n');
}

export function checkConfigFile(committed: string | undefined, manifest: Manifest): string[] {
  if (committed === undefined) return [`${OUTPUT} does not exist. Fix: run \`npm run gen:depcruise\`.`];
  return committed === renderConfig(manifest)
    ? []
    : [`${OUTPUT} is out of date with sections.json or scripts/gen-depcruise.ts. Fix: run \`npm run gen:depcruise\` and commit the result.`];
}

function main(args: string[]): number {
  const root = fileURLToPath(new URL('..', import.meta.url));
  const manifest = JSON.parse(readFileSync(`${root}sections.json`, 'utf8')) as Manifest;
  if (args.includes('--check')) {
    const file = `${root}${OUTPUT}`;
    const problems = checkConfigFile(existsSync(file) ? readFileSync(file, 'utf8') : undefined, manifest);
    if (problems.length > 0) {
      process.stderr.write(`check:deps failed:\n${problems.map((p) => `  - ${p}`).join('\n')}\n`);
      return 1;
    }
    return 0;
  }
  writeFileSync(`${root}${OUTPUT}`, renderConfig(manifest));
  process.stdout.write(`gen:depcruise: wrote ${OUTPUT} (${buildConfig(manifest).forbidden.length} rules).\n`);
  return 0;
}

if (process.argv[1] !== undefined && import.meta.url === pathToFileURL(process.argv[1]).href) process.exitCode = main(process.argv.slice(2));
