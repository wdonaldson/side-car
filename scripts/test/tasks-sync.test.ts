import { describe, expect, it } from 'vitest';
import { isDelivered, issueOfLine, issuesQuery, openTasks, parseIssues, tickTasks, type IssueInfo } from '../tasks-sync.js';
import { touchingTasks } from '../check-tasks-layout.js';

// F00 T099 (ADR-0025): the tick of a task comes from GitHub (its issue closed by a merged PR that names it), not from the PR's own edit of tasks.md.

const md = [
  '# Tasks',
  '',
  '- [ ] T001 [US1] Delivered (#10)',
  '',
  '- [ ] T002 [US1] Closed by a PR that names another task (#11)',
  '',
  '- [ ] T003 [US1] Still open (#12)',
  '',
  '- [x] T004 [US1] Already ticked (#13)',
  '',
  '- [ ] T005 [US1] Closed, but not by a merged PR (#14)',
  '',
  '- [ ] T006 [US1] No issue yet',
  '',
  '- [ ] T007 mentions (#99) in the middle and ends with its own (#15)',
  '',
].join('\n');

const closed = (merged: boolean, text: string): IssueInfo => ({ closed: true, closers: [{ merged, text }] });
const issues = new Map<number, IssueInfo>([
  [10, closed(true, 'F00 T001: the thing (#10)\nTask: T001. Closes #10.')],
  [11, closed(true, 'Task: T099. Closes #11.')],
  [12, { closed: false, closers: [] }],
  [13, closed(true, 'Task: T004. Closes #13.')],
  [14, closed(false, 'Task: T005. Closes #14.')],
  [15, closed(true, 'Task: T007, Closes #15')],
]);

describe('tasks:sync', () => {
  it('reads the issue a task ends with, and only that one', () => {
    expect(issueOfLine('- [ ] T007 mentions (#99) in the middle and ends with its own (#15)')).toBe(15);
    expect(issueOfLine('- [ ] T006 No issue yet')).toBeUndefined();
    expect(openTasks(md)).toEqual([
      { id: 'T001', issue: 10 },
      { id: 'T002', issue: 11 },
      { id: 'T003', issue: 12 },
      { id: 'T005', issue: 14 },
      { id: 'T007', issue: 15 },
    ]);
  });

  it('ticks a task whose issue a merged PR closed and that names the task, and nothing else', () => {
    const r = tickTasks(md, issues);
    expect(r.ticked).toEqual(['T001', 'T007']);
    expect(r.text).toContain('- [x] T001 [US1] Delivered (#10)');
    expect(r.text).toContain('- [ ] T002 [US1] Closed by a PR that names another task (#11)');
    expect(r.text).toContain('- [ ] T003 [US1] Still open (#12)');
    expect(r.text).toContain('- [ ] T005 [US1] Closed, but not by a merged PR (#14)');
    expect(r.text).toContain('- [ ] T006 [US1] No issue yet');
  });

  it('is idempotent, changes only the checkbox, and keeps the layout', () => {
    const once = tickTasks(md, issues);
    expect(tickTasks(once.text, issues).ticked).toEqual([]);
    expect(tickTasks(once.text, issues).text).toBe(once.text);
    expect(once.text.replace(/\[x\]/g, '[ ]')).toBe(md.replace(/\[x\]/g, '[ ]'));
    expect(touchingTasks(once.text)).toEqual([]);
  });

  it('matches the task id as a whole word', () => {
    expect(isDelivered('T001', closed(true, 'Task: T0011'))).toBe(false);
    expect(isDelivered('T001', closed(true, 'Task: T001.'))).toBe(true);
    expect(isDelivered('T001', undefined)).toBe(false);
  });

  it('asks GitHub for a batch of issues and reads the answer', () => {
    expect(issuesQuery([10, 11], 'acme/widgets')).toContain('i10: issue(number: 10)');
    expect(issuesQuery([10], 'acme/widgets')).toContain('owner: "acme", name: "widgets"');
    const parsed = parseIssues({
      data: { repository: { i10: { state: 'CLOSED', closedByPullRequestsReferences: { nodes: [{ merged: true, title: 'T', body: 'Task: T001' }] } }, i11: null } },
    });
    expect(parsed.get(10)).toEqual({ closed: true, closers: [{ merged: true, text: 'T\nTask: T001' }] });
    expect(parsed.has(11)).toBe(false);
  });
});
