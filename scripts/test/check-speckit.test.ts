import { execFileSync } from 'node:child_process';
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { checkSpeckit, featureOfDir, issuesNamed, parseTasks, summaryOf, type PulledSpec, type SectionInfo, type SpeckitInput } from '../check-speckit.js';

const sections: SectionInfo[] = [
  { id: 'storage', paths: ['server/src/sections/storage', 'e2e/storage'], epics: ['F00', 'F13'] },
  { id: 'sync', paths: ['server/src/sections/sync', 'web/src/sections/sync'], epics: ['F01'] },
  { id: 'focus', paths: ['server/src/sections/focus', 'web/src/sections/focus'], epics: ['F03'] },
  { id: 'shell', paths: ['web/src/shell', 'e2e/shell'], epics: ['F18'] },
];

const f00: PulledSpec = {
  dir: '000-architecture-foundation',
  spec: '- [ ] **AC-F00-9.1** it runs',
  tasks: [
    '# Tasks',
    '- [X] T061 [US9] Job queue in server/src/sections/storage/ (#159)',
    '- [x] T059 [US8] Layout primitives in web/src/shell/ (#148)',
    '- [ ] T052 [US6] Standalone proof in e2e/service/standalone.spec.ts',
  ].join('\n'),
};
const f01: PulledSpec = {
  dir: '001-source-connectors',
  spec: '- [ ] **AC-F01-1.1** it syncs',
  tasks: '- [ ] T001 [US1] Poll changes in server/src/sections/sync/ (#300)\n- [ ] T002 [US1] Poll again (#301)',
};

const input = (over: Partial<SpeckitInput>): SpeckitInput => ({ title: 'Do it (#159)', body: 'Closes #159', files: [], sections, specs: [f00], ...over });

describe('check:speckit', () => {
  describe('what counts as code', () => {
    it('exempts docs, specs, skills, mocks, packages, scripts and CI by path', () => {
      const r = checkSpeckit(input({ files: ['docs/a.md', 'specs/001-x/tasks.md', 'skills/x/SKILL.md', 'mocks/github/a.ts', 'packages/core/src/a.ts', 'scripts/a.ts', '.github/workflows/ci.yml', 'package.json'], title: 'x (#1)', body: 'Closes #1' }));
      expect(r).toEqual({ touched: [], exempt: true, problems: [] });
    });

    it('treats a file under a section path as code, and a prefix lookalike as not', () => {
      expect(checkSpeckit(input({ files: ['server/src/sections/storage/a.ts'] })).touched).toEqual(['storage']);
      expect(checkSpeckit(input({ files: ['server/src/sections/storage-extra/a.ts'], body: 'x', title: 'x' })).exempt).toBe(true);
    });

    it('fails code under web/src/sections/ that is not a section in sections.json', () => {
      const r = checkSpeckit(input({ files: ['web/src/sections/newthing/a.tsx'] }));
      expect(r.problems).toEqual([expect.stringContaining('web/src/sections/newthing is not a section in sections.json')]);
    });
  });

  describe('foundation work (F00)', () => {
    it('passes when the PR names an F00 task that exists, with its issue', () => {
      const r = checkSpeckit(input({ files: ['server/src/sections/storage/queue.ts'], body: 'Closes #159\n\nTask T061' }));
      expect(r).toEqual({ touched: ['storage'], exempt: false, problems: [] });
    });

    it('fails with no task id', () => {
      const r = checkSpeckit(input({ files: ['server/src/sections/storage/queue.ts'] }));
      expect(r.problems).toEqual([expect.stringContaining('names no spec-kit task')]);
    });

    it('fails with a task id that is not in any tasks.md', () => {
      const r = checkSpeckit(input({ files: ['server/src/sections/storage/queue.ts'], body: 'Closes #159. T999' }));
      expect(r.problems[0]).toMatch(/T999 is not in any pulled specs\/\*\/tasks\.md/);
    });

    it('fails when the PR names a different issue than the task ends with', () => {
      const r = checkSpeckit(input({ files: ['server/src/sections/storage/queue.ts'], title: 'Do it (#7)', body: 'Closes #7. T061' }));
      expect(r.problems[0]).toMatch(/T061 is issue #159 in tasks\.md, but the PR names #7/);
    });

    it('does not fail a PR for mentioning another task: only the task it delivers is judged', () => {
      const body = 'Closes #159\n\nT061 is the job queue. The layout task, T059, follows; T052 waits on the standalone proof.';
      expect(checkSpeckit(input({ files: ['server/src/sections/storage/queue.ts'], body })).problems).toEqual([]);
      // a mention of an id that does not exist is not judged either, while a task is delivered
      expect(checkSpeckit(input({ files: ['server/src/sections/storage/queue.ts'], body: 'Closes #159. T061, not T999' })).problems).toEqual([]);
    });

    it('still fails when every task named is a mention: none is the one the PR delivers', () => {
      const r = checkSpeckit(input({ files: ['server/src/sections/storage/queue.ts'], title: 'Do it (#7)', body: 'Closes #7. After T061 and T059' }));
      expect(r.problems).toEqual([expect.stringMatching(/T061 is issue #159/), expect.stringMatching(/T059 is issue #148/)]);
    });

    it('fails a task that has no issue yet, and says to sync', () => {
      const r = checkSpeckit(input({ files: ['e2e/service/x.ts', 'server/src/sections/storage/a.ts'], body: 'Closes #159. T052' }));
      expect(r.problems[0]).toMatch(/T052 \(000-architecture-foundation\) has no issue in tasks\.md\. Fix: run \/speckit-github-sync/);
    });

    it('covers a section whose epics are not F00 when the F00 task names its path', () => {
      const r = checkSpeckit(input({ files: ['web/src/shell/Sheet.tsx'], title: 'Kit (#148)', body: 'Closes #148. T059' }));
      expect(r.problems).toEqual([]);
    });
  });

  describe('feature work (F01 and up)', () => {
    it('says the feature is not pulled through spec-kit when its specs folder is missing', () => {
      const r = checkSpeckit(input({ files: ['server/src/sections/sync/poll.ts'], title: 'Poll (#300)', body: 'Closes #300' }));
      expect(r.problems).toEqual([expect.stringMatching(/Section sync \(F01\): F01 not pulled through spec-kit \(no specs\/001-\*\/tasks\.md\)\. Fix: run \/speckit-github-pull F01/)]);
    });

    it('does not let an F00 task stand in for an unpulled feature', () => {
      const r = checkSpeckit(input({ files: ['server/src/sections/sync/poll.ts'], title: 'Poll (#159)', body: 'Closes #159. T061' }));
      expect(r.problems[0]).toMatch(/F01 not pulled through spec-kit/);
    });

    it('passes with a task from the pulled feature and its issue', () => {
      const r = checkSpeckit(input({ specs: [f00, f01], files: ['server/src/sections/sync/poll.ts', 'web/src/sections/sync/Panel.tsx'], title: 'Poll (#300)', body: 'Closes #300\nTask T001' }));
      expect(r).toEqual({ touched: ['sync'], exempt: false, problems: [] });
    });

    it('fails a task of another feature, naming the section it does not cover', () => {
      const r = checkSpeckit(input({ specs: [f00, f01], files: ['server/src/sections/focus/a.ts', 'server/src/sections/sync/a.ts'], title: 'Poll (#300)', body: 'Closes #300\nTask T001' }));
      expect(r.problems).toEqual([expect.stringMatching(/Section focus \(F03\): F03 not pulled through spec-kit/)]);
    });

    it('fails a task of a pulled feature that is not the touched section\'s', () => {
      const f03: PulledSpec = { dir: '003-focus', tasks: '- [ ] T001 [US1] Focus list in server/src/sections/focus/ (#400)' };
      const r = checkSpeckit(input({ specs: [f00, f01, f03], files: ['server/src/sections/focus/a.ts'], title: 'Poll (#300)', body: 'Closes #300\nTask T001' }));
      expect(r.problems[0]).toMatch(/T001 does not cover section focus \(epics F03\)/);
    });
  });

  describe('bug fixes', () => {
    it('passes with "Bug: AC-..." that a pulled spec defines, and its issue', () => {
      const r = checkSpeckit(input({ files: ['server/src/sections/storage/test/x.test.ts'], title: 'Fix (#212)', body: 'Fixes #212\nBug: AC-F00-9.1' }));
      expect(r.problems).toEqual([]);
    });

    it('fails an AC no spec defines, and a bug with no issue', () => {
      const r = checkSpeckit(input({ files: ['server/src/sections/storage/a.ts'], title: 'Fix', body: 'Bug: AC-F00-1.7' }));
      expect(r.problems).toEqual([expect.stringContaining('no pulled specs/*/spec.md defines that AC'), expect.stringContaining('A bug fix names its issue')]);
    });
  });

  describe('what the check says', () => {
    it('says why an exempt PR passes, and what a covered one touched, and counts the problems of a failure', () => {
      expect(summaryOf({ touched: [], exempt: true, problems: [] }, 2)).toBe("check:speckit: 2 changed files, none in a section's code (docs, specs, skills, mocks, packages, scripts and config are exempt): no task needed.");
      expect(summaryOf({ touched: ['storage', 'sync'], exempt: false, problems: [] }, 3)).toMatch(/touches storage, sync and names a pulled spec-kit task/);
      expect(summaryOf({ touched: ['storage'], exempt: false, problems: ['a', 'b'] }, 3)).toBe('check:speckit failed with 2 problems.');
    });

    it('is a pass with a notice on GitHub Actions, for a PR that is exempt by path', () => {
      const root = fileURLToPath(new URL('../../', import.meta.url));
      const out = execFileSync('node', ['scripts/check-speckit.ts'], { cwd: root, encoding: 'utf8', env: { ...process.env, GITHUB_ACTIONS: 'true', GITHUB_STEP_SUMMARY: '', FILES: 'docs/a.md,AGENTS.md', TITLE: 'Docs (#9)', BODY: 'Closes #9' } });
      expect(out).toMatch(/^check:speckit: 2 changed files, none in a section's code/);
      expect(out).toMatch(/::notice title=spec-kit task::check:speckit: 2 changed files/);
    });

    it('is a failure with a non-zero exit for code with no task', () => {
      const root = fileURLToPath(new URL('../../', import.meta.url));
      const run = (): string => execFileSync('node', ['scripts/check-speckit.ts'], { cwd: root, encoding: 'utf8', stdio: 'pipe', env: { ...process.env, FILES: 'server/src/sections/storage/a.ts', TITLE: 'x (#9)', BODY: 'Closes #9' } });
      expect(run).toThrow(/names no spec-kit task|not pulled through spec-kit/);
    });
  });

  describe('the CI job (pr-checks.yml)', () => {
    const yml = readFileSync(fileURLToPath(new URL('../../.github/workflows/pr-checks.yml', import.meta.url)), 'utf8');
    const job = yml.slice(yml.indexOf('  spec-kit-task:'));

    it('exists as the check named "spec-kit task", and runs on every push to the branch as well as when the PR is opened or edited', () => {
      expect(job).toMatch(/name: spec-kit task/);
      expect(job).toMatch(/run: node scripts\/check-speckit\.ts/);
      expect(yml).toMatch(/types: \[opened, edited, reopened, synchronize\]/);
    });

    it('has no job-level condition, so it always reports and can be a required check; Dependabot is skipped by step', () => {
      const header = job.slice(0, job.indexOf('steps:'));
      expect(header).not.toMatch(/^\s+if:/m);
      expect(job).toMatch(/if: github\.actor == 'dependabot\[bot\]'/);
    });
  });

  describe('parsing', () => {
    it('reads tasks, their issues and the feature of a folder', () => {
      expect(parseTasks('- [x] T012 [P] [US1] Thing (#34)\ntext T013\n  - [ ] T014 Sub (#1) (#2)', '001-x')).toEqual([
        { id: 'T012', dir: '001-x', feature: 'F01', line: '- [x] T012 [P] [US1] Thing (#34)', issues: [34] },
        { id: 'T014', dir: '001-x', feature: 'F01', line: '- [ ] T014 Sub (#1) (#2)', issues: [1, 2] },
      ]);
      expect(featureOfDir('018-theming')).toBe('F18');
      expect(featureOfDir('specs')).toBeUndefined();
    });

    it('reads the issues a PR names from the title and the body', () => {
      expect(issuesNamed('Do it (#5)', 'Closes #5, refs #6 and fixes: #7. Not #8')).toEqual([5, 6, 7]);
    });
  });

  it('passes a docs-only PR and fails a code PR with no task, against the real repo', () => {
    const root = fileURLToPath(new URL('../../', import.meta.url));
    const manifest = JSON.parse(readFileSync(`${root}sections.json`, 'utf8')) as { sections: SectionInfo[] };
    const specs: PulledSpec[] = readdirSync(`${root}specs`, { withFileTypes: true })
      .filter((e) => e.isDirectory() && /^\d{3}-/.test(e.name))
      .map((e) => ({ dir: e.name, tasks: existsSync(`${root}specs/${e.name}/tasks.md`) ? readFileSync(`${root}specs/${e.name}/tasks.md`, 'utf8') : '', spec: '' }));
    const real = (files: string[], body: string) => checkSpeckit({ title: 'x (#9)', body, files, sections: manifest.sections, specs });
    expect(real(['docs/x.md', 'AGENTS.md'], 'Closes #9').problems).toEqual([]);
    // Whichever section's epics are not pulled yet (this changes as features are pulled): code there needs the pull first.
    const pulled = new Set(specs.map((x) => featureOfDir(x.dir)));
    const unpulled = manifest.sections.find((x) => x.epics.every((e) => !pulled.has(e)));
    if (unpulled !== undefined) expect(real([`${unpulled.paths[0] ?? ''}/x.ts`], 'Closes #9').problems[0]).toMatch(/not pulled through spec-kit/);
    expect(real(['web/src/shell/Sheet.tsx'], 'Closes #148\nT059').problems[0]).toBeUndefined();
  });
});
