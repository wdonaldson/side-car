import { readdirSync, readFileSync, existsSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { checkSkills, gitIgnores, parseFrontmatter, pathsIn, scriptsIn, skillsInTable, type SkillsInput } from '../check-skills.js';

const skill = (name: string, over: { fm?: string; body?: string } = {}): string =>
  `---\n${over.fm ?? `name: ${name}\ndescription: Use when working on ${name} in the repo.`}\n---\n\n# ${name}\n\n${over.body ?? 'Rules.'}\n`;

const agents = (names: string[]): string =>
  ['# Agents', '', '| Working on | Read |', '|---|---|', ...names.map((n) => `| Something | \`skills/${n}/SKILL.md\` |`), '', 'After.'].join('\n');
const readme = (names: string[]): string =>
  ['# Skills', '', '| Skill | Load when the agent |', '|---|---|', ...names.map((n) => `| [\`${n}\`](${n}/SKILL.md) | does it |`), ''].join('\n');

const base = (names: string[] = ['prdash-a', 'prdash-b']): SkillsInput => ({
  agents: agents(names),
  skillsReadme: readme(names),
  skills: Object.fromEntries(names.map((n) => [n, skill(n)])),
  exists: () => true,
  topLevel: new Set(['docs', 'server', 'scripts']),
  scripts: new Set(['ci', 'test', 'check:docs']),
});

describe('check:skills', () => {
  it('passes when frontmatter, both tables, paths and scripts agree', () => {
    expect(checkSkills(base())).toEqual([]);
  });

  describe('frontmatter', () => {
    it('reads name and description, with a description that continues on indented lines', () => {
      expect(parseFrontmatter('---\nname: a-b\ndescription: Use when\n  x and y\n---\nbody')).toEqual({ name: 'a-b', description: 'Use when x and y' });
      expect(parseFrontmatter('# no block')).toBeUndefined();
    });

    it('fails a skill with no frontmatter, no name, a name that is not the folder, or a bad description', () => {
      const s = base();
      s.skills['prdash-a'] = '# no frontmatter';
      s.skills['prdash-b'] = skill('prdash-b', { fm: 'name: other\ndescription: Use when x' });
      expect(checkSkills(s)).toEqual([
        expect.stringContaining('skills/prdash-a/SKILL.md has no frontmatter'),
        expect.stringContaining('name "other" is not the folder name "prdash-b"'),
      ]);
      s.skills['prdash-a'] = skill('prdash-a', { fm: 'description: Use when x' });
      s.skills['prdash-b'] = skill('prdash-b', { fm: 'name: Prdash_B\ndescription: Use when x' });
      expect(checkSkills(s)).toEqual([expect.stringContaining('frontmatter has no name'), expect.stringContaining('must be lowercase letters, digits and hyphens')]);
      s.skills['prdash-a'] = skill('prdash-a', { fm: 'name: prdash-a\ndescription: ' });
      s.skills['prdash-b'] = skill('prdash-b', { fm: `name: prdash-b\ndescription: Use when ${'x'.repeat(1030)}` });
      expect(checkSkills(s)).toEqual([expect.stringContaining('frontmatter has no description'), expect.stringContaining('over the 1024 limit')]);
      s.skills['prdash-b'] = skill('prdash-b', { fm: 'name: prdash-b\ndescription: A skill about things' });
      s.skills['prdash-a'] = skill('prdash-a');
      expect(checkSkills(s)).toEqual([expect.stringContaining('does not start with "Use when"')]);
    });

    it('fails a skill folder with no SKILL.md', () => {
      const s = base();
      s.skills['prdash-b'] = undefined;
      expect(checkSkills(s)).toEqual([expect.stringContaining('skills/prdash-b/SKILL.md is missing')]);
    });
  });

  describe('the AGENTS.md router and the skills README', () => {
    it('fails a skill the router does not list, and a router row for a skill that has no folder', () => {
      const s = base();
      s.agents = agents(['prdash-a', 'prdash-ghost']);
      expect(checkSkills(s)).toEqual([
        expect.stringContaining('AGENTS.md does not list skills/prdash-b'),
        expect.stringContaining('AGENTS.md lists skills/prdash-ghost, which has no folder'),
        expect.stringContaining('AGENTS.md names skills/prdash-ghost/SKILL.md, which does not exist'),
      ]);
    });

    it('fails the skills README the same way', () => {
      const s = base();
      s.skillsReadme = readme(['prdash-a']);
      expect(checkSkills(s)).toEqual([expect.stringContaining('skills/README.md does not list skills/prdash-b')]);
    });

    it('accepts a skill listed in several rows and a row that names two skills', () => {
      const s = base();
      s.agents = ['| Working on | Read |', '|---|---|', '| x | `skills/prdash-a/SKILL.md` |', '| y | `skills/prdash-a/SKILL.md`, `skills/prdash-b/SKILL.md` |'].join('\n');
      expect(checkSkills(s)).toEqual([]);
    });

    it('fails when a table is gone', () => {
      const s = base();
      s.agents = '# no table';
      expect(checkSkills(s)).toEqual([expect.stringContaining('AGENTS.md has no skills table')]);
      expect(skillsInTable('# x', 'Skill')).toBeUndefined();
    });
  });

  describe('files and commands a skill names', () => {
    it('finds backticked repo paths and ignores placeholders, globs, URLs and home paths', () => {
      const text = 'See `docs/adr/0003-x.md`, `server/src/sections/` and `scripts/`; not `<data dir>/logs`, `docs/adr/NNNN-*.md`, `~/.config/x`, `a/b`, `../up/x`, `https://x.dev/docs/y`.';
      expect(pathsIn(text, new Set(['docs', 'server', 'scripts']))).toEqual(['docs/adr/0003-x.md', 'server/src/sections', 'scripts']);
    });

    it('fails a path that does not exist, and names the skill', () => {
      const s = base();
      s.skills['prdash-a'] = skill('prdash-a', { body: 'Read `docs/gone.md` and `docs/here.md`.' });
      s.exists = (p) => p !== 'docs/gone.md';
      expect(checkSkills(s)).toEqual([expect.stringContaining('skills/prdash-a/SKILL.md names `docs/gone.md`, which does not exist')]);
    });

    it('lets a path that git ignores be missing: it is generated, and exists once its tool has run', () => {
      const s = base();
      s.topLevel = new Set(['docs', 'server', 'scripts', 'reports']);
      s.skills['prdash-a'] = skill('prdash-a', { body: 'Read `reports/ac-traceability.json` and `docs/gone.md`.' });
      s.exists = () => false;
      s.ignored = (p) => p.startsWith('reports/');
      expect(checkSkills(s)).toEqual([expect.stringContaining('names `docs/gone.md`, which does not exist')]);
      s.ignored = () => false;
      expect(checkSkills(s)).toEqual([expect.stringContaining('names `reports/ac-traceability.json`, which does not exist'), expect.stringContaining('names `docs/gone.md`')]);
    });

    it('finds npm scripts in prose and fences, and bare check: names', () => {
      const text = 'Run `npm run check:docs` then\n```sh\nnpm run perf -- --x\nnpm test\n```\nand `check:ac` or `eval:agent --check`; `git commit` is not one.';
      expect(scriptsIn(text).sort()).toEqual(['check:ac', 'check:docs', 'eval:agent', 'perf', 'test']);
    });

    it('fails a script that is not defined', () => {
      const s = base();
      s.skills['prdash-b'] = skill('prdash-b', { body: 'Use `npm run shots` and `check:docs`.' });
      expect(checkSkills(s)).toEqual([expect.stringContaining('names the command `npm run shots`, which is not an npm script')]);
    });
  });

  it('knows a generated, ignored path from the repo: reports is ignored, docs is not', () => {
    const root = fileURLToPath(new URL('../../', import.meta.url));
    expect(gitIgnores(root, 'reports/ac-traceability.json')).toBe(true);
    expect(gitIgnores(root, 'docs/architecture.md')).toBe(false);
  });

  it('passes on the real repo', () => {
    const root = fileURLToPath(new URL('../../', import.meta.url));
    const read = (p: string): string => readFileSync(`${root}${p}`, 'utf8');
    const skills: Record<string, string | undefined> = {};
    for (const e of readdirSync(`${root}skills`, { withFileTypes: true })) if (e.isDirectory()) skills[e.name] = read(`skills/${e.name}/SKILL.md`);
    const scripts = new Set(Object.keys((JSON.parse(read('package.json')) as { scripts: Record<string, string> }).scripts));
    for (const w of ['server', 'web']) for (const k of Object.keys((JSON.parse(read(`${w}/package.json`)) as { scripts?: Record<string, string> }).scripts ?? {})) scripts.add(k);
    expect(
      checkSkills({ agents: read('AGENTS.md'), skillsReadme: read('skills/README.md'), skills, exists: (p) => existsSync(`${root}${p}`), ignored: (p) => gitIgnores(root, p), topLevel: new Set(readdirSync(root)), scripts }),
    ).toEqual([]);
  });
});
