/**
 * tasks:sync (F00 T099, ADR-0025). A pull request no longer ticks its own task in `specs/<NNN>-*\/tasks.md`: that one line was edited by
 * almost every PR (about 85 times a day), and a tick is a fact GitHub already holds. This script reads it back and ticks the tasks that are done.
 *
 * A task is ticked when its issue (the `(#N)` at the end of its line) is closed, and one of the pull requests that closed it is merged and
 * names that task id (`Task: T012` in its title or body). A task whose issue was closed any other way, or by a PR that names another task,
 * is left alone. It only ever ticks: a ticked task stays ticked, so running it twice changes nothing, and it never edits anything but the
 * checkbox, so the blank-line layout (`check:tasks-layout`) is untouched.
 *
 *   npm run tasks:sync                      tick what is done, in the working tree
 *   npm run tasks:sync -- --dry-run         list what would be ticked, change nothing
 *   npm run tasks:sync -- --commit --issue N
 *       ticks, then puts the change on its own branch as one "chore: tick tasks" commit, pushes the branch and opens a pull request
 *       that refs issue N. Nothing is ever pushed to main: the PR goes through a train like any other.
 *
 * It reads GitHub through the `gh` command (the user's own sign-in); it does not read or print a token.
 */
import { spawnSync } from 'node:child_process';
import { readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { fileURLToPath, pathToFileURL } from 'node:url';

const REPO = process.env['TASKS_SYNC_REPO'] ?? 'wdonaldson/side-car';

/** A task line: `- [ ] T012 [P] [US1] Do it (#34)`. */
const TASK = /^(\s*[-*]\s+\[)([ xX])(\]\s+)(T\d{3})\b(.*)$/;

export interface Closer {
  merged: boolean;
  /** The PR's title and body. */
  text: string;
}

export interface IssueInfo {
  closed: boolean;
  /** The pull requests that closed it (GitHub's own link between them). */
  closers: Closer[];
}

export interface OpenTask {
  id: string;
  issue: number;
}

/** The issue a task ends with: the last `(#N)` of its line, when it ends the line. */
export function issueOfLine(line: string): number | undefined {
  const m = /\(#(\d+)\)\s*$/.exec(line);
  return m?.[1] === undefined ? undefined : Number(m[1]);
}

/** The tasks of a tasks.md that are not ticked yet and have an issue. */
export function openTasks(markdown: string): OpenTask[] {
  const out: OpenTask[] = [];
  for (const line of markdown.split('\n')) {
    const m = TASK.exec(line);
    if (m?.[2] !== ' ' || m[4] === undefined) continue;
    const issue = issueOfLine(line);
    if (issue !== undefined) out.push({ id: m[4], issue });
  }
  return out;
}

/** Whether the issue was closed by a merged PR that names this task. */
export function isDelivered(id: string, info: IssueInfo | undefined): boolean {
  if (info === undefined || !info.closed) return false;
  const named = new RegExp(`\\b${id}\\b`);
  return info.closers.some((c) => c.merged && named.test(c.text));
}

/** The markdown with the delivered tasks ticked, and which they were. Only a checkbox changes. */
export function tickTasks(markdown: string, issues: ReadonlyMap<number, IssueInfo>): { text: string; ticked: string[] } {
  const ticked: string[] = [];
  const text = markdown
    .split('\n')
    .map((line) => {
      const m = TASK.exec(line);
      if (m?.[2] !== ' ' || m[4] === undefined) return line;
      const issue = issueOfLine(line);
      if (issue === undefined || !isDelivered(m[4], issues.get(issue))) return line;
      ticked.push(m[4]);
      return `${m[1]}x${m[3]}${m[4]}${m[5] ?? ''}`;
    })
    .join('\n');
  return { text, ticked };
}

/** One GraphQL query for a batch of issues. */
export function issuesQuery(numbers: readonly number[], repo: string = REPO): string {
  const [owner = '', name = ''] = repo.split('/');
  const fields = 'state closedByPullRequestsReferences(first: 10, includeClosedPrs: true) { nodes { merged title body } }';
  const items = numbers.map((n) => `i${n}: issue(number: ${n}) { ${fields} }`).join(' ');
  return `query { repository(owner: ${JSON.stringify(owner)}, name: ${JSON.stringify(name)}) { ${items} } }`;
}

export function parseIssues(json: unknown): Map<number, IssueInfo> {
  const out = new Map<number, IssueInfo>();
  const repo = (json as { data?: { repository?: Record<string, unknown> } }).data?.repository ?? {};
  for (const [key, value] of Object.entries(repo)) {
    const n = Number(key.slice(1));
    const issue = value as { state?: string; closedByPullRequestsReferences?: { nodes?: { merged?: boolean; title?: string; body?: string }[] } } | null;
    if (issue === null || !Number.isFinite(n)) continue;
    out.set(n, {
      closed: issue.state === 'CLOSED',
      closers: (issue.closedByPullRequestsReferences?.nodes ?? []).map((p) => ({ merged: p.merged === true, text: `${p.title ?? ''}\n${p.body ?? ''}` })),
    });
  }
  return out;
}

function gh(args: string[]): string {
  const r = spawnSync('gh', args, { encoding: 'utf8', maxBuffer: 64 * 1024 * 1024 });
  if (r.status !== 0) throw new Error(`gh ${args[0] ?? ''} failed: ${r.stderr.trim() || 'is gh installed and signed in?'}`);
  return r.stdout;
}

function fetchIssues(numbers: readonly number[]): Map<number, IssueInfo> {
  const out = new Map<number, IssueInfo>();
  for (let i = 0; i < numbers.length; i += 40) {
    const batch = numbers.slice(i, i + 40);
    for (const [k, v] of parseIssues(JSON.parse(gh(['api', 'graphql', '-f', `query=${issuesQuery(batch)}`])))) out.set(k, v);
  }
  return out;
}

function git(args: string[]): string {
  const r = spawnSync('git', args, { encoding: 'utf8' });
  if (r.status !== 0) throw new Error(`git ${args.join(' ')} failed: ${r.stderr.trim()}`);
  return r.stdout.trim();
}

function main(args: string[]): number {
  const root = fileURLToPath(new URL('..', import.meta.url));
  const files = readdirSync(`${root}specs`, { withFileTypes: true })
    .filter((d) => d.isDirectory())
    .map((d) => `specs/${d.name}/tasks.md`)
    .filter((f) => {
      try {
        readFileSync(`${root}${f}`);
        return true;
      } catch {
        return false;
      }
    });
  const texts = new Map(files.map((f) => [f, readFileSync(`${root}${f}`, 'utf8')]));
  const wanted = [...new Set([...texts.values()].flatMap((t) => openTasks(t).map((o) => o.issue)))];
  const issues = wanted.length === 0 ? new Map<number, IssueInfo>() : fetchIssues(wanted);
  const ticked: string[] = [];
  const changed: string[] = [];
  for (const [f, text] of texts) {
    const r = tickTasks(text, issues);
    if (r.ticked.length === 0) continue;
    ticked.push(...r.ticked);
    changed.push(f);
    if (!args.includes('--dry-run')) writeFileSync(`${root}${f}`, r.text);
  }
  if (ticked.length === 0) {
    process.stdout.write('tasks:sync: nothing to tick; every task that was delivered is already ticked.\n');
    return 0;
  }
  process.stdout.write(`tasks:sync: ${args.includes('--dry-run') ? 'would tick' : 'ticked'} ${ticked.length} task${ticked.length === 1 ? '' : 's'}: ${ticked.join(', ')}\n`);
  if (!args.includes('--commit') || args.includes('--dry-run')) return 0;

  const issueArg = args[args.indexOf('--issue') + 1];
  if (!args.includes('--issue') || issueArg === undefined || !/^\d+$/.test(issueArg)) {
    process.stderr.write('tasks:sync --commit needs --issue N (the issue the PR refs; a PR title ends with (#N)).\n');
    return 1;
  }
  const branch = `chore/tick-tasks-${new Date().toISOString().slice(0, 16).replace(/[-:T]/g, '')}`;
  git(['checkout', '-b', branch]);
  git(['add', ...changed]);
  git(['commit', '-m', `chore: tick tasks\n\nTicked ${ticked.join(', ')}: their issues are closed by merged PRs that name them.\n\nCo-Authored-By: Claude Sonnet 5.5 <noreply@anthropic.com>`]);
  git(['push', '-u', 'origin', branch]);
  const body = `Refs #${issueArg}\n\nTicks ${ticked.join(', ')} in tasks.md: each task's issue is closed by a merged PR that names the task (\`npm run tasks:sync\`, F00 T099).\n\n🤖 Generated with [Claude Code](https://claude.com/claude-code)`;
  process.stdout.write(`${gh(['pr', 'create', '--repo', REPO, '--base', 'main', '--head', branch, '--title', `chore: tick tasks (#${issueArg})`, '--body', body]).trim()}\n`);
  return 0;
}

if (process.argv[1] !== undefined && import.meta.url === pathToFileURL(process.argv[1]).href) {
  try {
    process.exit(main(process.argv.slice(2)));
  } catch (e) {
    process.stderr.write(`tasks:sync failed: ${e instanceof Error ? e.message : String(e)}\n`);
    process.exit(1);
  }
}
