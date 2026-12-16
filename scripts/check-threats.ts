/**
 * check:threats (AC-F00-4.1, AC-F00-4.2), run by check:docs. docs/security/threat-model.md must have:
 *   - a Threats table (ID | Surface | STRIDE | Threat | Control | Test) with at least one row for every surface and
 *     every STRIDE category, each row naming a control and a test;
 *   - a Structural controls table (Principle | Rule | Mechanism | Control | Where | Test) with a row for constitution
 *     principle IV and each of the four rules of principle V, each enforced by a type, a boundary or a single code path.
 * A test is written `@TM-NAME` and exists when a test, spec or contract-kit file (outside dependency folders) has `@TM-NAME` in a test name.
 * One that does not exist yet is written `@TM-NAME (planned #N)`, naming the issue that will add it; the check fails
 * once the test exists and the "planned" mark is still there, so the mark cannot go stale.
 */
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

export const SURFACES: readonly string[] = ['Loopback server', 'Credentials', 'Worktrees and agent runs', 'PR content', 'UI'];
export const STRIDE: readonly string[] = ['Spoofing', 'Tampering', 'Repudiation', 'Information disclosure', 'Denial of service', 'Elevation of privilege'];
export const PRINCIPLE_ROWS: readonly string[] = ['IV', 'V.1', 'V.2', 'V.3', 'V.4'];
export const MECHANISMS: readonly string[] = ['type', 'boundary', 'single code path'];

const MODEL = 'docs/security/threat-model.md';
const SKIP = new Set(['node_modules', 'dist', '.git', '.claude', 'coverage', 'playwright-report', 'test-results']);
/** Fixture ids, not tests: the one file that writes `@TM-` ids to exercise this check. */
const FIXTURE_FILES = new Set(['scripts/test/check-threats.test.ts']);
const TEST_FILE = /\.(test|spec|kit)\.tsx?$/;
const TEST_ID = /@(TM-[A-Z0-9-]+)(?:`)?(?:\s*\(planned(?:\s+#(\d+))?\))?/g;

const cells = (line: string): string[] =>
  line
    .trim()
    .replace(/^\|/, '')
    .replace(/\|$/, '')
    .split('|')
    .map((c) => c.trim());

/** The rows (as header-keyed cells) of the table whose header starts with the given column names. */
function table(markdown: string, header: readonly string[]): Record<string, string>[] | undefined {
  const lines = markdown.split('\n');
  const start = lines.findIndex((l) => {
    const c = cells(l);
    return l.trim().startsWith('|') && header.every((h, i) => c[i] === h);
  });
  if (start < 0) return undefined;
  const rows: Record<string, string>[] = [];
  for (const line of lines.slice(start + 2)) {
    if (!line.trim().startsWith('|')) break;
    const c = cells(line);
    rows.push(Object.fromEntries(header.map((h, i) => [h, c[i] ?? ''])));
  }
  return rows;
}

/** Ids of the form TM-NAME that a test, spec or contract-kit file names, outside dependency folders and this check's own fixtures. */
export function scanTestIds(root: string): Set<string> {
  const found = new Set<string>();
  const walk = (dir: string): void => {
    for (const e of readdirSync(join(root, dir), { withFileTypes: true })) {
      if (e.isDirectory()) {
        if (!SKIP.has(e.name)) walk(`${dir}${e.name}/`);
      } else if (TEST_FILE.test(e.name) && !FIXTURE_FILES.has(`${dir}${e.name}`)) {
        for (const m of readFileSync(join(root, dir, e.name), 'utf8').matchAll(/@(TM-[A-Z0-9-]+)/g)) if (m[1] !== undefined) found.add(m[1]);
      }
    }
  };
  walk('');
  return found;
}

function checkTests(where: string, id: string, cell: string, tests: Set<string>): string[] {
  const problems: string[] = [];
  const refs = [...cell.matchAll(TEST_ID)];
  if (refs.length === 0) {
    return [`${where}: ${id} names no test id. Fix: write \`@TM-...\` for an existing test, or \`@TM-... (planned #N)\` with the issue that will add it.`];
  }
  for (const m of refs) {
    const name = m[1] ?? '';
    const planned = m[0].includes('(planned');
    const issue = m[2];
    if (tests.has(name)) {
      if (planned) problems.push(`${where}: ${id} marks @${name} planned${issue === undefined ? '' : ` (#${issue})`}, but a test carries it. Fix: remove "(planned${issue === undefined ? '' : ` #${issue}`})".`);
    } else if (!planned || issue === undefined) {
      problems.push(`${where}: ${id} names @${name}, which no test carries. Fix: add the tag to its test name, or mark it \`(planned #N)\` with the issue that will add it.`);
    }
  }
  return problems;
}

export function checkThreatModel(markdown: string, tests: Set<string>): string[] {
  const problems: string[] = [];

  const threats = table(markdown, ['ID', 'Surface', 'STRIDE', 'Threat', 'Control', 'Test']);
  if (threats === undefined) {
    problems.push(`${MODEL} has no threats table. Fix: add a table with the columns ID | Surface | STRIDE | Threat | Control | Test.`);
  } else {
    const covered = new Set<string>();
    const ids = new Map<string, number>();
    for (const t of threats) {
      const id = t.ID === '' ? '(no id)' : (t.ID ?? '');
      ids.set(id, (ids.get(id) ?? 0) + 1);
      const surfaceOk = SURFACES.includes(t.Surface ?? '');
      const strideOk = STRIDE.includes(t.STRIDE ?? '');
      if (!surfaceOk) problems.push(`Threats: ${id} has unknown surface "${t.Surface}". Fix: use one of ${SURFACES.join(', ')}.`);
      if (!strideOk) problems.push(`Threats: ${id} has unknown STRIDE category "${t.STRIDE}". Fix: use one of ${STRIDE.join(', ')}.`);
      if (surfaceOk && strideOk) covered.add(`${t.Surface}/${t.STRIDE}`);
      if ((t.Control ?? '') === '') problems.push(`Threats: ${id} names no control. Fix: say what stops or limits the threat.`);
      problems.push(...checkTests('Threats', id, t.Test ?? '', tests));
    }
    for (const [id, n] of ids) if (n > 1) problems.push(`Threats: ${id} is used by more than one row. Fix: give each threat its own id.`);
    for (const surface of SURFACES) {
      for (const category of STRIDE) {
        if (!covered.has(`${surface}/${category}`)) {
          problems.push(`Threats: no threat for ${surface} / ${category}. Fix: add a row, or explain in a row why the category is met by another control.`);
        }
      }
    }
  }

  const structural = table(markdown, ['Principle', 'Rule', 'Mechanism', 'Control', 'Where', 'Test']);
  if (structural === undefined) {
    problems.push(`${MODEL} has no structural controls table. Fix: add a table with the columns Principle | Rule | Mechanism | Control | Where | Test.`);
  } else {
    for (const key of PRINCIPLE_ROWS) {
      if (!structural.some((s) => s.Principle === key)) {
        problems.push(`Structural controls: no row for ${key}. Fix: add the control for that ${key === 'IV' ? 'principle' : 'rule of principle V'}.`);
      }
    }
    for (const s of structural) {
      const id = s.Principle ?? '';
      const parts = (s.Mechanism ?? '').split(',').map((p) => p.trim());
      if (parts.some((p) => !MECHANISMS.includes(p)) || parts.length === 0) {
        problems.push(`Structural controls: ${id} has mechanism "${s.Mechanism}". Fix: use type, boundary or single code path (a convention is not enough).`);
      }
      problems.push(...checkTests('Structural controls', id, s.Test ?? '', tests));
    }
  }
  return problems;
}

export function checkThreats(root: string): string[] {
  const path = join(root, MODEL);
  if (!existsSync(path)) return [`${MODEL} does not exist. Fix: write the STRIDE threat model (#108).`];
  return checkThreatModel(readFileSync(path, 'utf8'), scanTestIds(root));
}

function main(): number {
  const problems = checkThreats(fileURLToPath(new URL('..', import.meta.url)));
  if (problems.length > 0) {
    process.stderr.write(`check:threats failed with ${problems.length} problem${problems.length === 1 ? '' : 's'}:\n${problems.map((p) => `  - ${p}`).join('\n')}\n`);
    return 1;
  }
  process.stdout.write('check:threats: every surface and STRIDE category is covered; every test exists or is planned.\n');
  return 0;
}

if (process.argv[1] !== undefined && import.meta.url === pathToFileURL(process.argv[1]).href) process.exitCode = main();
