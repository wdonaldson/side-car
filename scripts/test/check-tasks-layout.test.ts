import { execFileSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { parseTasks } from '../check-speckit.js';
import { checkTasksLayout, separateTasks, touchingTasks } from '../check-tasks-layout.js';

// F00 T082 (ADR-0025): task lines never touch, so two PRs editing neighbouring tasks merge cleanly.

const TOUCHING = ['# Tasks', '', '- [ ] T001 [US1] First (#1)', '- [ ] T002 [US1] Second (#2)', '- [x] T003 Third (#3)', '', 'Notes.', '- [ ] T004 Fourth (#4)'].join('\n');

describe('the layout of a tasks.md', () => {
  it('finds the task lines that touch the one above', () => {
    expect(touchingTasks(TOUCHING)).toEqual([4, 5]);
    expect(touchingTasks(separateTasks(TOUCHING))).toEqual([]);
  });

  it('separating changes nothing but blank lines, and the tasks and their issues are read as before', () => {
    const fixed = separateTasks(TOUCHING);
    expect(fixed.split('\n').filter((l) => l !== '')).toEqual(TOUCHING.split('\n').filter((l) => l !== ''));
    expect(parseTasks(fixed, '001-x').map((t) => [t.id, t.issues])).toEqual(parseTasks(TOUCHING, '001-x').map((t) => [t.id, t.issues]));
    expect(separateTasks(fixed)).toBe(fixed);
  });

  it('names the file and the fix', () => {
    const [problem] = checkTasksLayout(new Map([['specs/001-x/tasks.md', TOUCHING]]));
    expect(problem).toContain('specs/001-x/tasks.md');
    expect(problem).toContain('--write');
    expect(checkTasksLayout(new Map([['specs/001-x/tasks.md', separateTasks(TOUCHING)]]))).toEqual([]);
  });
});

describe('two branches that edit neighbouring tasks', () => {
  const git = (cwd: string, ...args: string[]): string =>
    execFileSync('git', ['-c', 'user.name=Test', '-c', 'user.email=test@example.com', '-c', 'commit.gpgsign=false', ...args], { cwd, encoding: 'utf8' });

  function merge(layout: (s: string) => string): { conflicted: boolean; text: string } {
    const dir = mkdtempSync(join(tmpdir(), 'prdash-tasks-'));
    try {
      git(dir, 'init', '-q', '-b', 'main');
      const file = join(dir, 'tasks.md');
      writeFileSync(file, layout(['# Tasks', '', '- [ ] T001 One (#1)', '- [ ] T002 Two (#2)', '- [ ] T003 Three (#3)', ''].join('\n')));
      git(dir, 'add', '.');
      git(dir, 'commit', '-q', '-m', 'base');
      for (const [branch, from, to] of [['a', '- [ ] T001', '- [x] T001'], ['b', '- [ ] T002', '- [x] T002']] as const) {
        git(dir, 'checkout', '-q', '-b', branch, 'main');
        writeFileSync(file, readFileSync(file, 'utf8').replace(from, to));
        git(dir, 'commit', '-q', '-am', branch);
      }
      git(dir, 'checkout', '-q', 'a');
      try {
        git(dir, 'merge', '-q', '--no-edit', 'b');
        return { conflicted: false, text: readFileSync(file, 'utf8') };
      } catch {
        return { conflicted: true, text: readFileSync(file, 'utf8') };
      }
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  }

  it('conflict when the task lines touch, which is why they are kept apart', () => {
    expect(merge((s) => s).conflicted).toBe(true);
  });

  it('merge cleanly when the task lines stand apart, each keeping its own tick', () => {
    const merged = merge(separateTasks);
    expect(merged.conflicted).toBe(false);
    expect(merged.text).toContain('- [x] T001');
    expect(merged.text).toContain('- [x] T002');
    expect(merged.text).toContain('- [ ] T003');
  });
});
