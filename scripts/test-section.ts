/**
 * test:section runs one section's tests (ADR-0018, AC-F00-8.1): its Vitest project, generated from sections.json.
 *
 *   npm run test:section -- ranking            the section's Vitest project
 *   npm run test:section -- ranking -t score   anything after the name goes to Vitest
 *
 * An unknown name lists the sections that have tests, so a typo is a one-line fix. The section's Playwright suite is
 * `npm run e2e -- --project "<section>-*"`.
 */
import { spawnSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { fileURLToPath, pathToFileURL } from 'node:url';
import type { Manifest } from './check-sections.js';
import { vitestProjects } from './lib/projects.js';
import { diskFs } from './lib/repo-fs.js';

/** The project to run for a name, or the message to print when there is none. */
export function resolveSection(name: string | undefined, projects: readonly string[]): { project: string } | { error: string } {
  const list = projects.join(', ');
  if (name === undefined || name === '') return { error: `Usage: npm run test:section -- <section> [vitest options]\nSections with tests: ${list}.` };
  const project = projects.find((p) => p === name);
  if (project === undefined) {
    const close = projects.filter((p) => p.includes(name) || name.includes(p));
    return { error: `No section "${name}" has tests.${close.length > 0 ? ` Did you mean ${close.join(' or ')}?` : ''}\nSections with tests: ${list}.` };
  }
  return { project };
}

export function main(args: string[], root = fileURLToPath(new URL('..', import.meta.url))): number {
  const manifest = JSON.parse(readFileSync(`${root}sections.json`, 'utf8')) as Manifest;
  const projects = vitestProjects(manifest, diskFs(root)).map((p) => p.name);
  const [name, ...rest] = args;
  const got = resolveSection(name, projects);
  if ('error' in got) {
    process.stderr.write(`${got.error}\n`);
    return 2;
  }
  const result = spawnSync('npx', ['vitest', 'run', '--project', got.project, ...rest], { cwd: root, stdio: 'inherit', shell: process.platform === 'win32' });
  if (result.error !== undefined) {
    process.stderr.write(`test:section: could not start npx: ${result.error.message}\n`);
    return 1;
  }
  return result.status ?? 1;
}

if (process.argv[1] !== undefined && import.meta.url === pathToFileURL(process.argv[1]).href) process.exitCode = main(process.argv.slice(2));
