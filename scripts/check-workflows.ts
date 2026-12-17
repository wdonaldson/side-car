/**
 * check:workflows (#19). The rules every GitHub Actions workflow in .github/workflows keeps:
 *   - every `uses:` of a third-party action is pinned by its full 40-character commit SHA, with the version in a
 *     trailing comment (`# v1.2.3`); a local action (`./...`) is allowed;
 *   - the workflow sets top-level `permissions:` and grants no write access at the top level;
 *   - it runs on `pull_request`, never `pull_request_target`;
 *   - it names no secret (`secrets.` other than the automatic GITHUB_TOKEN, which `github.token` also gives).
 *   - the file parses as YAML (a plain scalar holding ": " reads as a mapping, and GitHub then refuses to load the whole
 *     workflow, so none of its jobs run and its required checks never report).
 * The other rules are plain text over the YAML. Every problem names the file and ends with the fix.
 */
import { readdirSync, readFileSync } from 'node:fs';
import { load } from 'js-yaml';
import { fileURLToPath, pathToFileURL } from 'node:url';

const USES = /^\s*(?:-\s+)?uses:\s*(\S+)(?:\s*#\s*(.*))?$/;

export function checkWorkflow(file: string, text: string): string[] {
  const problems: string[] = [];
  try {
    load(text);
  } catch (e) {
    const where = e instanceof Error && 'mark' in e ? ` at line ${String((e as { mark?: { line?: number } }).mark?.line === undefined ? '?' : ((e as { mark: { line: number } }).mark.line + 1))}` : '';
    const why = (e instanceof Error ? e.message : String(e)).split('\n')[0] ?? '';
    problems.push(`${file}${where}: not valid YAML, so GitHub will not load this workflow (${why}). Fix: quote the value, or use a block scalar ("run: |") when it holds ": " or " #".`);
    return problems;
  }
  const lines = text.split('\n');
  lines.forEach((raw, i) => {
    const line = raw.replace(/\r$/, '');
    const at = `${file}:${i + 1}`;
    if (/^\s*#/.test(line)) return;
    const m = USES.exec(line);
    if (m !== null) {
      const ref = m[1] ?? '';
      if (ref.startsWith('./') || ref.startsWith('docker://')) return;
      if (!/^[\w.-]+\/[\w./-]+@[0-9a-f]{40}$/.test(ref)) problems.push(`${at}: "${ref}" is not pinned by a full commit SHA. Fix: use owner/repo@<40 hex characters> # vX.Y.Z.`);
      else if ((m[2] ?? '').trim() === '') problems.push(`${at}: "${ref}" has no version comment. Fix: add "# vX.Y.Z" after the SHA.`);
    }
    if (/\bpull_request_target\b/.test(line)) problems.push(`${at}: pull_request_target runs with write access on code from forks. Fix: use pull_request.`);
    const secret = /secrets\.([A-Za-z0-9_]+)/.exec(line);
    if (secret !== null && secret[1] !== 'GITHUB_TOKEN') problems.push(`${at}: secrets.${secret[1] ?? ''} is used. Fix: the mocks need no secrets; none may be added.`);
  });

  const top = /^permissions:\s*(.*)$/m.exec(text);
  if (top === null) problems.push(`${file}: no top-level "permissions:". Fix: add "permissions:" with "contents: read" and nothing broader.`);
  else {
    const block = text.slice(text.indexOf(top[0]) + top[0].length).split('\n');
    const inline = (top[1] ?? '').trim();
    if (/write/.test(inline) || inline === 'write-all') problems.push(`${file}: top-level permissions grant write access. Fix: top level stays read-only; give a job the write it needs.`);
    for (const l of block) {
      if (l.trim() === '') continue;
      if (!/^\s/.test(l)) break;
      if (/:\s*write\b/.test(l)) problems.push(`${file}: top-level permissions grant write access ("${l.trim()}"). Fix: top level stays read-only; give a job the write it needs.`);
    }
  }
  return problems;
}

export function checkWorkflows(files: Record<string, string>): string[] {
  const names = Object.keys(files);
  if (names.length === 0) return ['.github/workflows: no workflow. Fix: ci.yml runs npm run ci.'];
  return names.flatMap((n) => checkWorkflow(n, files[n] ?? ''));
}

function main(): number {
  const root = fileURLToPath(new URL('..', import.meta.url));
  const dir = `${root}.github/workflows/`;
  const files: Record<string, string> = {};
  for (const f of readdirSync(dir).filter((n) => /\.ya?ml$/.test(n))) files[`.github/workflows/${f}`] = readFileSync(`${dir}${f}`, 'utf8');
  const problems = checkWorkflows(files);
  if (problems.length > 0) {
    process.stderr.write(`check:workflows failed with ${problems.length} problem${problems.length === 1 ? '' : 's'}:\n${problems.map((p) => `  - ${p}`).join('\n')}\n`);
    return 1;
  }
  process.stdout.write(`check:workflows: ${Object.keys(files).length} workflows, every action pinned by SHA, read-only permissions, no pull_request_target, no secrets.\n`);
  return 0;
}

if (process.argv[1] !== undefined && import.meta.url === pathToFileURL(process.argv[1]).href) process.exitCode = main();
