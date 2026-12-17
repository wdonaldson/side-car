/**
 * check:skills (#20). The agent skills in skills/ are what AGENTS.md says they are, and say true things:
 *   1. every skills/<name>/SKILL.md opens with frontmatter that has a `name` (the folder name, lowercase letters, digits
 *      and hyphens, at most 64 characters) and a `description` (at most 1024 characters, saying when to load it);
 *   2. the AGENTS.md router table ("Working on" / "Read") and the table in skills/README.md each list every skill folder,
 *      and name no skill that has no folder;
 *   3. every file or folder a skill names in backticks (a path that starts at a top-level folder of the repo) exists, or is
 *      ignored by git (a generated file, such as a report, is there once its tool has run);
 *   4. every npm script a skill names (`npm run x`, `npm test`, or a bare `check:x`) exists in the root or a workspace.
 * Relative Markdown links in a skill are checked by check:docs. Every problem names the file and ends with the fix.
 */
import { execFileSync } from 'node:child_process';
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { fileURLToPath, pathToFileURL } from 'node:url';

export interface SkillsInput {
  /** AGENTS.md */
  agents: string;
  /** skills/README.md */
  skillsReadme: string;
  /** Skill folder name to the content of its SKILL.md (`undefined` when the folder has none). */
  skills: Record<string, string | undefined>;
  /** Does this repo-relative path exist? */
  exists: (path: string) => boolean;
  /**
   * Is this path ignored by git? A file a skill names that a tool writes and git ignores (`reports/ac-traceability.json`)
   * is generated, not missing: it exists after the tool has run, so its absence is not a mistake in the skill.
   */
  ignored?: (path: string) => boolean;
  /** The entries at the top of the repo, to tell a repo path from other slashed text. */
  topLevel: ReadonlySet<string>;
  /** Every npm script name in the root and the workspaces. */
  scripts: ReadonlySet<string>;
}

export interface Frontmatter {
  name?: string;
  description?: string;
}

const NAME = /^[a-z0-9]+(-[a-z0-9]+)*$/;
const SKILL_PATH = /skills\/([a-z0-9-]+)\/SKILL\.md/g;
const SCRIPT_PREFIX = /^(check|eval|test|perf|e2e|gen|contracts|ac-owners|mocks|build|dev|record|baseline|affected|sbom):[\w:-]+$/;

/** The `key: value` pairs of the leading `---` block; a value may continue on indented lines. */
export function parseFrontmatter(markdown: string): Frontmatter | undefined {
  const m = /^---\r?\n([\s\S]*?)\r?\n---(?:\r?\n|$)/.exec(markdown);
  if (m?.[1] === undefined) return undefined;
  const out: Record<string, string> = {};
  let key: string | undefined;
  for (const line of m[1].split(/\r?\n/)) {
    const kv = /^([A-Za-z][\w-]*):\s*(.*)$/.exec(line);
    if (kv?.[1] !== undefined) {
      key = kv[1];
      out[key] = (kv[2] ?? '').trim().replace(/^(["'])(.*)\1$/, '$2');
    } else if (key !== undefined && /^\s+\S/.test(line)) out[key] = `${out[key] ?? ''} ${line.trim()}`.trim();
  }
  return { ...(out['name'] === undefined ? {} : { name: out['name'] }), ...(out['description'] === undefined ? {} : { description: out['description'] }) };
}

/** The skill folders a Markdown table names, in the rows after a header whose first cell is `first`. */
export function skillsInTable(markdown: string, first: string): string[] | undefined {
  const lines = markdown.split('\n');
  const header = lines.findIndex((l) => l.trimStart().startsWith('|') && l.split('|')[1]?.trim() === first);
  if (header < 0) return undefined;
  const names: string[] = [];
  for (const line of lines.slice(header + 2)) {
    if (!line.trimStart().startsWith('|')) break;
    for (const m of line.matchAll(SKILL_PATH)) if (m[1] !== undefined) names.push(m[1]);
    for (const m of line.matchAll(/\[`(prdash-[a-z0-9-]+)`\]/g)) if (m[1] !== undefined) names.push(m[1]);
  }
  return names;
}

/** Backticked repo paths in a skill: start at a top-level folder, no placeholder or glob characters. */
export function pathsIn(markdown: string, topLevel: ReadonlySet<string>): string[] {
  const found = new Set<string>();
  for (const m of markdown.matchAll(/`([^`\n]+)`/g)) {
    const token = (m[1] ?? '').trim().replace(/[.,;:]+$/, '');
    if (!/^[\w@.\-/]+$/.test(token) || !token.includes('/') || token.includes('..') || /NNNN|\.\.\./.test(token)) continue;
    const first = token.split('/')[0] ?? '';
    if (topLevel.has(first)) found.add(token.replace(/\/$/, ''));
  }
  return [...found];
}

/** npm scripts a skill names: `npm run x`, `npm test`, and a bare `check:x` style token in backticks. */
export function scriptsIn(markdown: string): string[] {
  const found = new Set<string>();
  for (const m of markdown.matchAll(/\bnpm run ([\w:.-]+)/g)) if (m[1] !== undefined) found.add(m[1]);
  for (const m of markdown.matchAll(/\bnpm (test|ci)\b/g)) if (m[1] !== undefined) found.add(m[1]);
  for (const m of markdown.matchAll(/`([^`\n]+)`/g)) {
    const word = (m[1] ?? '').trim().split(/\s+/)[0] ?? '';
    if (SCRIPT_PREFIX.test(word)) found.add(word);
  }
  return [...found];
}

export function checkSkills(input: SkillsInput): string[] {
  const problems: string[] = [];
  const folders = Object.keys(input.skills).sort();

  for (const folder of folders) {
    const path = `skills/${folder}/SKILL.md`;
    const text = input.skills[folder];
    if (text === undefined) {
      problems.push(`${path} is missing. Fix: add a SKILL.md to skills/${folder}/, or remove the folder.`);
      continue;
    }
    const fm = parseFrontmatter(text);
    if (fm === undefined) {
      problems.push(`${path} has no frontmatter. Fix: start the file with a "---" block holding name: ${folder} and a description.`);
    } else {
      if (fm.name === undefined || fm.name === '') problems.push(`${path}: frontmatter has no name. Fix: add "name: ${folder}".`);
      else if (!NAME.test(fm.name) || fm.name.length > 64) problems.push(`${path}: name "${fm.name}" must be lowercase letters, digits and hyphens, at most 64 characters. Fix: rename it to "${folder}".`);
      else if (fm.name !== folder) problems.push(`${path}: name "${fm.name}" is not the folder name "${folder}". Fix: make them the same.`);
      if (fm.description === undefined || fm.description === '') problems.push(`${path}: frontmatter has no description. Fix: add one that starts "Use when" and says what the agent is doing.`);
      else if (fm.description.length > 1024) problems.push(`${path}: description is ${fm.description.length} characters, over the 1024 limit. Fix: shorten it.`);
      else if (!/^use when\b/i.test(fm.description)) problems.push(`${path}: description does not start with "Use when". Fix: say when an agent should load the skill, so it can choose.`);
    }
    for (const p of pathsIn(text, input.topLevel)) {
      if (!input.exists(p) && input.ignored?.(p) !== true) problems.push(`${path} names \`${p}\`, which does not exist. Fix: correct the path, or remove the mention if the file is gone.`);
    }
    for (const s of scriptsIn(text)) {
      if (!input.scripts.has(s)) problems.push(`${path} names the command \`npm run ${s}\`, which is not an npm script. Fix: correct it, or remove it if the script is gone.`);
    }
  }

  const listed = (label: string, file: string, names: string[] | undefined, hint: string): void => {
    if (names === undefined) {
      problems.push(`${file} has no skills table (${hint}). Fix: restore it.`);
      return;
    }
    const seen = new Set(names);
    for (const n of folders) if (!seen.has(n)) problems.push(`${file} does not list skills/${n}. Fix: add it to ${label}.`);
    for (const n of seen) if (!folders.includes(n)) problems.push(`${file} lists skills/${n}, which has no folder. Fix: remove the row or add the skill.`);
  };
  listed('the router table', 'AGENTS.md', skillsInTable(input.agents, 'Working on'), 'a table with a "Working on" column');
  listed('the table', 'skills/README.md', skillsInTable(input.skillsReadme, 'Skill'), 'a table with a "Skill" column');

  for (const m of input.agents.matchAll(SKILL_PATH)) {
    const n = m[1] ?? '';
    if (!folders.includes(n)) problems.push(`AGENTS.md names skills/${n}/SKILL.md, which does not exist. Fix: correct the path or add the skill.`);
  }
  return [...new Set(problems)];
}

/** Asks git, so a generated folder is known from `.gitignore` and not from a list kept here. `git check-ignore -q` exits 0 when ignored. */
export function gitIgnores(root: string, path: string): boolean {
  try {
    execFileSync('git', ['check-ignore', '-q', '--', path], { cwd: root, stdio: 'ignore' });
    return true;
  } catch {
    return false;
  }
}

function main(): number {
  const root = fileURLToPath(new URL('..', import.meta.url));
  const read = (p: string): string => readFileSync(`${root}${p}`, 'utf8');
  const skills: Record<string, string | undefined> = {};
  for (const e of readdirSync(`${root}skills`, { withFileTypes: true })) {
    if (e.isDirectory()) skills[e.name] = existsSync(`${root}skills/${e.name}/SKILL.md`) ? read(`skills/${e.name}/SKILL.md`) : undefined;
  }
  const scripts = new Set<string>();
  const addScripts = (p: string): void => {
    if (existsSync(`${root}${p}`)) for (const k of Object.keys((JSON.parse(read(p)) as { scripts?: Record<string, string> }).scripts ?? {})) scripts.add(k);
  };
  addScripts('package.json');
  for (const dir of ['packages', 'mocks']) if (existsSync(`${root}${dir}`)) for (const e of readdirSync(`${root}${dir}`)) addScripts(`${dir}/${e}/package.json`);
  for (const dir of ['server', 'web']) addScripts(`${dir}/package.json`);

  const problems = checkSkills({
    agents: read('AGENTS.md'),
    skillsReadme: read('skills/README.md'),
    skills,
    exists: (p) => existsSync(`${root}${p}`),
    ignored: (p) => gitIgnores(root, p),
    topLevel: new Set(readdirSync(root)),
    scripts,
  });
  if (problems.length > 0) {
    process.stderr.write(`check:skills failed with ${problems.length} problem${problems.length === 1 ? '' : 's'}:\n${problems.map((p) => `  - ${p}`).join('\n')}\n`);
    return 1;
  }
  process.stdout.write(`check:skills: ${Object.keys(skills).length} skills, each with valid frontmatter, listed in AGENTS.md and skills/README.md, every file and npm script they name exists.\n`);
  return 0;
}

if (process.argv[1] !== undefined && import.meta.url === pathToFileURL(process.argv[1]).href) process.exitCode = main();
