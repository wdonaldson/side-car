import { existsSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { countByFile, render } from '../report-hotspots.js';
import { ERROR_LINES, SIZE_EXCEPTIONS, WARN_LINES } from '../lib/size-limits.js';

// F00 T097 (ADR-0025): the file-size limits and the report of the most-touched files.

const root = fileURLToPath(new URL('../../', import.meta.url));

describe('the size limits', () => {
  it('warn before they fail', () => {
    expect(WARN_LINES).toBeLessThan(ERROR_LINES);
  });

  it('allow an exception only with the task that splits the file, and only for a file that exists', () => {
    for (const [file, task] of Object.entries(SIZE_EXCEPTIONS)) {
      expect(task, `${file} must name a task from tasks.md`).toMatch(/^T\d{3}$/);
      expect(existsSync(`${root}${file}`), `${file} no longer exists: remove its exception`).toBe(true);
    }
  });
});

describe('the hotspot report', () => {
  const log = ['@a1', 'web/src/main.tsx', 'package.json', '', '@b2', 'web/src/main.tsx', 'server/src/x.ts', '@c3', 'web/src/main.tsx', 'package.json'].join('\n');

  it('counts the changes that touched each file, most first', () => {
    expect(countByFile(log)).toEqual([
      { file: 'web/src/main.tsx', changes: 3 },
      { file: 'package.json', changes: 2 },
      { file: 'server/src/x.ts', changes: 1 },
    ]);
  });

  it('counts a file once per change, even when the log lists it twice (a merge commit)', () => {
    expect(countByFile(['@a', 'x.ts', 'x.ts'].join('\n'))).toEqual([{ file: 'x.ts', changes: 1 }]);
  });

  it('marks the long files and the exceptions, and says so when there are no changes', () => {
    const text = render(
      [
        { file: 'a.ts', changes: 5, lines: ERROR_LINES + 1 },
        { file: 'mocks/ado/src/server.ts', changes: 4, lines: 742 },
        { file: 'b.ts', changes: 3, lines: WARN_LINES + 1 },
        { file: 'c.ts', changes: 2, lines: 30 },
      ],
      7,
      { 'mocks/ado/src/server.ts': 'T096' },
    );
    expect(text).toContain('OVER THE LIMIT');
    expect(text).toContain('(exception, T096)');
    expect(text).toMatch(/b\.ts\s+401 lines {2}long/);
    expect(render([], 7)).toContain('No merged changes');
  });
});
