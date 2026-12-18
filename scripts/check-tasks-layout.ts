/**
 * check:tasks-layout (F00 T082, ADR-0025). In every specs/<NNN>-*\/tasks.md two task lines never touch: a line that is not a task
 * stands between them (a blank one). Git conflicts when two branches change lines that touch, and a PR changes only its own task
 * line (its checkbox, its issue), so tasks that touch turn two agents working on neighbouring tasks into a merge conflict every time.
 * `npm run check:tasks-layout -- --write` puts the blank lines in.
 */
import { readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { fileURLToPath, pathToFileURL } from 'node:url';

/** The same line `check:speckit` reads as a task: `- [ ] T012 [P] [US1] Do it (#34)`. */
const TASK = /^\s*[-*]\s+\[[ xX]\]\s+T\d{3}\b/;

/** The task lines (1-based) that touch the task line above them. */
export function touchingTasks(markdown: string): number[] {
  const lines = markdown.split('\n');
  const found: number[] = [];
  for (let i = 1; i < lines.length; i += 1) if (TASK.test(lines[i] ?? '') && TASK.test(lines[i - 1] ?? '')) found.push(i + 1);
  return found;
}

/** The same text with a blank line between every two task lines that touch. */
export function separateTasks(markdown: string): string {
  const out: string[] = [];
  for (const line of markdown.split('\n')) {
    if (TASK.test(line) && TASK.test(out[out.length - 1] ?? '')) out.push('');
    out.push(line);
  }
  return out.join('\n');
}

export function checkTasksLayout(files: ReadonlyMap<string, string>): string[] {
  return [...files].flatMap(([path, text]) => {
    const at = touchingTasks(text);
    return at.length === 0
      ? []
      : [`${path}: task lines ${at.slice(0, 5).join(', ')}${at.length > 5 ? ` and ${String(at.length - 5)} more` : ''} touch the task above them. Fix: run "npm run check:tasks-layout -- --write" (a blank line between tasks, so two PRs that edit neighbouring tasks merge without a conflict).`];
  });
}

function main(): void {
  const root = fileURLToPath(new URL('..', import.meta.url));
  const files = new Map<string, string>();
  for (const e of readdirSync(`${root}specs`, { withFileTypes: true })) {
    if (!e.isDirectory()) continue;
    try {
      files.set(`specs/${e.name}/tasks.md`, readFileSync(`${root}specs/${e.name}/tasks.md`, 'utf8'));
    } catch {
      // A spec folder with no tasks.md has nothing to check.
    }
  }
  if (process.argv.includes('--write')) {
    for (const [path, text] of files) if (touchingTasks(text).length > 0) writeFileSync(`${root}${path}`, separateTasks(text));
    process.stdout.write('check:tasks-layout: separated the task lines\n');
    return;
  }
  const problems = checkTasksLayout(files);
  if (problems.length > 0) {
    process.stderr.write(`check:tasks-layout failed with ${String(problems.length)} problem${problems.length === 1 ? '' : 's'}:\n${problems.map((p) => `  - ${p}`).join('\n')}\n`);
    process.exit(1);
  }
  process.stdout.write(`check:tasks-layout: the task lines of ${String(files.size)} tasks.md files stand apart.\n`);
}

if (process.argv[1] !== undefined && import.meta.url === pathToFileURL(process.argv[1]).href) main();
