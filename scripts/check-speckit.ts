/**
 * check:speckit. Every feature build runs through spec-kit (owner rule): a pull request that touches code in a section
 * must name a task from a pulled specs/<NNN>-*\/tasks.md, and that task's issue.
 *
 *   - Code is any file under a section's `paths` in sections.json (server, web, e2e, theme, shell, the launcher), and
 *     anything under web/src/sections/. Everything else (docs, specs, skills, mocks, packages, scripts, .github, config)
 *     is exempt by path: a PR that touches only those passes with no task.
 *   - The PR (title or body) names a task id `T012`. It must exist in a pulled tasks.md, the PR must name the issue that
 *     task ends with `(#N)` (Closes, Fixes or Refs), and the task must cover each touched section: its spec is one of the
 *     section's epics in sections.json, or the task line names one of the section's paths (F00 foundation work names its F00
 *     task, for example T059 in web/src/shell/).
 *   - A section whose epics are not pulled gets "not pulled through spec-kit": run /speckit-github-pull first.
 *   - A bug fix may instead say `Bug: AC-Fnn-x.y` (the AC it breaks, which must exist in a pulled spec.md) and name its issue.
 *
 * Only the task a PR delivers is judged (the one whose issue the PR names); another task's id in the text is a mention.
 * The CI job (pr-checks.yml) runs it on the PR: TITLE and BODY from the environment, the files from `git diff` against BASE
 * (default origin/main). It uses only Node built-ins so the workflow can run it without installing the repo.
 * Every problem ends with the fix.
 */
import { execFileSync } from 'node:child_process';
import { appendFileSync, existsSync, readdirSync, readFileSync } from 'node:fs';
import { fileURLToPath, pathToFileURL } from 'node:url';

export interface SectionInfo {
  id: string;
  paths: string[];
  epics: string[];
}

export interface PulledSpec {
  /** The folder name, `001-source-connectors`. */
  dir: string;
  /** tasks.md, when the folder has one. */
  tasks?: string;
  /** spec.md, when the folder has one. */
  spec?: string;
}

export interface SpeckitInput {
  title: string;
  body: string;
  /** Changed files, repository-relative with `/`. */
  files: string[];
  sections: SectionInfo[];
  specs: PulledSpec[];
}

export interface TaskInfo {
  id: string;
  dir: string;
  feature: string;
  line: string;
  issues: number[];
}

export interface SpeckitResult {
  /** Sections whose code the PR touches. */
  touched: string[];
  exempt: boolean;
  problems: string[];
}

/** `001-x` is F01, `018-x` is F18, `000-x` is F00. */
export const featureOfDir = (dir: string): string | undefined => {
  const m = /^\d(\d{2})-/.exec(dir);
  return m?.[1] === undefined ? undefined : `F${m[1]}`;
};

/** The task lines of a tasks.md: `- [ ] T012 [P] [US1] Do it (#34)`. */
export function parseTasks(markdown: string, dir: string): TaskInfo[] {
  const out: TaskInfo[] = [];
  for (const line of markdown.split('\n')) {
    const m = /^\s*[-*]\s+\[[ xX]\]\s+(T\d{3})\b(.*)$/.exec(line);
    if (m?.[1] === undefined) continue;
    const issues = [...line.matchAll(/\(#(\d+)\)/g)].map((i) => Number(i[1]));
    out.push({ id: m[1], dir, feature: featureOfDir(dir) ?? '', line: line.trim(), issues });
  }
  return out;
}

/** Issue numbers a PR names: `(#N)` at the end of the title, and Closes, Fixes, Resolves or Refs `#N` in the body. */
export function issuesNamed(title: string, body: string): number[] {
  const found = new Set<number>();
  const t = /\(#(\d+)\)\s*$/.exec(title.trim());
  if (t?.[1] !== undefined) found.add(Number(t[1]));
  for (const m of body.matchAll(/\b(?:close[sd]?|fix(?:es|ed)?|resolve[sd]?|refs?)\s*:?\s+#(\d+)/gi)) found.add(Number(m[1]));
  return [...found];
}

const inSection = (file: string, s: SectionInfo): boolean => s.paths.some((p) => file === p || file.startsWith(`${p}/`));

export function checkSpeckit(input: SpeckitInput): SpeckitResult {
  const problems: string[] = [];
  const touched = new Set<string>();
  const unknown = new Set<string>();
  for (const file of input.files) {
    const hit = input.sections.filter((s) => inSection(file, s));
    for (const s of hit) touched.add(s.id);
    const web = /^web\/src\/sections\/([^/]+)/.exec(file)?.[1];
    if (hit.length === 0 && web !== undefined) unknown.add(web);
  }
  if (touched.size === 0 && unknown.size === 0) return { touched: [], exempt: true, problems };

  const pulledFeatures = new Set(input.specs.filter((s) => s.tasks !== undefined).map((s) => featureOfDir(s.dir)).filter((f): f is string => f !== undefined));
  const tasks = new Map<string, TaskInfo[]>();
  for (const spec of input.specs) {
    if (spec.tasks === undefined) continue;
    for (const t of parseTasks(spec.tasks, spec.dir)) tasks.set(t.id, [...(tasks.get(t.id) ?? []), t]);
  }
  const prIssues = issuesNamed(input.title, input.body);
  const prIssueText = prIssues.length === 0 ? 'no issue' : prIssues.map((n) => `#${n}`).join(', ');
  const where = `${[...touched].sort().join(', ')}${unknown.size > 0 ? `${touched.size > 0 ? ', ' : ''}web/src/sections/${[...unknown].sort().join(', web/src/sections/')}` : ''}`;

  for (const u of unknown) problems.push(`web/src/sections/${u} is not a section in sections.json. Fix: add the section (and its epic) to sections.json before building in it.`);

  // A bug fix names the AC it breaks instead of a task.
  const bug = /\bBug(?:\s+of)?\s*:?\s+(AC-F\d{2}-\d+\.\d+)/i.exec(input.body)?.[1];
  if (bug !== undefined) {
    const defined = input.specs.some((s) => s.spec?.includes(bug) === true);
    if (!defined) problems.push(`The PR says "Bug: ${bug}", but no pulled specs/*/spec.md defines that AC. Fix: correct the AC id, or pull the feature through spec-kit first.`);
    if (prIssues.length === 0) problems.push(`A bug fix names its issue. Fix: add "Fixes #N" (the type:bug issue, which names ${bug}) to the PR body.`);
    return { touched: [...touched], exempt: false, problems };
  }

  // A PR delivers the task whose issue it names. Other task ids in the text are mentions ("the ownership task, T012, follows")
  // and are not judged: an id is only a problem when no task the PR names is one it delivers.
  const named = [...new Set([...input.title.matchAll(/\bT\d{3}\b/g), ...input.body.matchAll(/\bT\d{3}\b/g)].map((m) => m[0]))];
  const valid: TaskInfo[] = [];
  const unmatched: string[] = [];
  for (const id of named) {
    const found = tasks.get(id);
    if (found === undefined) {
      unmatched.push(`${id} is not in any pulled specs/*/tasks.md. Fix: name the task you deliver (it must come from /speckit-tasks and /speckit-github-sync), not a made-up id.`);
      continue;
    }
    const matching = found.filter((t) => t.issues.length > 0 && t.issues.some((n) => prIssues.includes(n)));
    if (matching.length > 0) valid.push(...matching);
    else if (found.every((t) => t.issues.length === 0)) unmatched.push(`${id} (${found[0]?.dir ?? ''}) has no issue in tasks.md. Fix: run /speckit-github-sync so the task ends with its issue (#N), then name that issue in the PR ("Closes #N" or "Refs #N").`);
    else unmatched.push(`${id} is issue ${[...new Set(found.flatMap((t) => t.issues))].map((n) => `#${n}`).join(' or ')} in tasks.md, but the PR names ${prIssueText}. Fix: name that issue ("Closes #N" or "Refs #N") in the title and body, or name the task whose issue the PR closes.`);
  }
  if (valid.length === 0) problems.push(...unmatched);

  const notPulled = (id: string): string | undefined => {
    const s = input.sections.find((x) => x.id === id);
    const unpulled = s?.epics.filter((e) => !pulledFeatures.has(e)) ?? [];
    return s !== undefined && unpulled.length === s.epics.length
      ? `Section ${id} (${s.epics.join(', ')}): ${unpulled.join(', ')} not pulled through spec-kit (no specs/${unpulled[0]?.replace('F', '0') ?? '0nn'}-*/tasks.md). Fix: run /speckit-github-pull ${unpulled[0] ?? 'Fnn'}, sync its tasks, and build from one of them.`
      : undefined;
  };

  if (named.length === 0) {
    const unpulled = [...touched].map(notPulled).filter((m): m is string => m !== undefined);
    problems.push(...unpulled);
    if (unpulled.length < touched.size) {
      problems.push(`The PR changes code in ${where} but names no spec-kit task. Fix: build it from a task in specs/<NNN>-*/tasks.md: put its id (T012) and its issue in the PR body ("Closes #N"), or for a bug say "Bug: AC-Fnn-x.y".`);
    }
  } else if (valid.length > 0) {
    for (const id of touched) {
      const s = input.sections.find((x) => x.id === id);
      if (s === undefined || valid.some((t) => s.epics.includes(t.feature) || s.paths.some((p) => t.line.includes(p)))) continue;
      problems.push(
        notPulled(id) ??
          `${valid.map((t) => t.id).join(', ')} does not cover section ${id} (epics ${s.epics.join(', ')}): its spec is not one of them and its text names none of ${s.paths.join(', ')}. Fix: name a task of ${s.epics.filter((e) => pulledFeatures.has(e)).join(' or ')}, or add the path to the task that covers this work.`,
      );
    }
  }
  return { touched: [...touched], exempt: false, problems: [...new Set(problems)] };
}

/** One line saying what the check found, for the log and the job summary: a PR the check exempts passes with it, not silently. */
export function summaryOf(result: SpeckitResult, fileCount: number): string {
  if (result.problems.length > 0) return `check:speckit failed with ${result.problems.length} problem${result.problems.length === 1 ? '' : 's'}.`;
  return result.exempt
    ? `check:speckit: ${fileCount} changed file${fileCount === 1 ? '' : 's'}, none in a section's code (docs, specs, skills, mocks, packages, scripts and config are exempt): no task needed.`
    : `check:speckit: the change touches ${result.touched.join(', ')} and names a pulled spec-kit task with its issue.`;
}

function loadSpecs(root: string): PulledSpec[] {
  const dir = `${root}specs`;
  if (!existsSync(dir)) return [];
  return readdirSync(dir, { withFileTypes: true })
    .filter((e) => e.isDirectory() && /^\d{3}-/.test(e.name))
    .map((e) => {
      const read = (f: string): string | undefined => (existsSync(`${dir}/${e.name}/${f}`) ? readFileSync(`${dir}/${e.name}/${f}`, 'utf8') : undefined);
      const tasks = read('tasks.md');
      const spec = read('spec.md');
      return { dir: e.name, ...(tasks === undefined ? {} : { tasks }), ...(spec === undefined ? {} : { spec }) };
    });
}

function main(): number {
  const root = fileURLToPath(new URL('..', import.meta.url));
  const manifest = JSON.parse(readFileSync(`${root}sections.json`, 'utf8')) as { sections: SectionInfo[] };
  const base = process.env['BASE'] ?? 'origin/main';
  const files =
    process.env['FILES'] !== undefined
      ? process.env['FILES'].split(',').filter(Boolean)
      : execFileSync('git', ['diff', '--name-only', `${base}...HEAD`], { cwd: root, encoding: 'utf8' }).split('\n').filter(Boolean);
  const result = checkSpeckit({
    title: process.env['TITLE'] ?? '',
    body: process.env['BODY'] ?? '',
    files,
    sections: manifest.sections.map((s) => ({ id: s.id, paths: s.paths, epics: s.epics })),
    specs: loadSpecs(root),
  });
  if (result.problems.length > 0) {
    process.stderr.write(`check:speckit failed with ${result.problems.length} problem${result.problems.length === 1 ? '' : 's'}:\n${result.problems.map((p) => `  - ${p}`).join('\n')}\n`);
    return 1;
  }
  const line = summaryOf(result, files.length);
  process.stdout.write(`${line}\n`);
  // On GitHub Actions, say it on the check's page too, so an exempt PR shows a pass with its reason rather than a bare tick.
  if (process.env['GITHUB_ACTIONS'] === 'true') {
    process.stdout.write(`::notice title=spec-kit task::${line}\n`);
    const summary = process.env['GITHUB_STEP_SUMMARY'];
    if (summary !== undefined && summary !== '') appendFileSync(summary, `${line}\n`);
  }
  return 0;
}

if (process.argv[1] !== undefined && import.meta.url === pathToFileURL(process.argv[1]).href) process.exitCode = main();
