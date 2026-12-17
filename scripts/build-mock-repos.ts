/**
 * Builds the scenarios under mocks/scenarios/ that are derived from default.json (T017, #144): `empty-org` (people,
 * teams and repos, nothing to review) and `large-queue` (a few hundred open PRs on each platform, to exercise paging,
 * ranking and the queue's speed). Each repo's git history is built from its scenario when a mock starts with git, so
 * a PR's branch, files and shas are real; what is written here is the JSON those histories are built from.
 *
 *   tsx scripts/build-mock-repos.ts          # write the files
 *   tsx scripts/build-mock-repos.ts --check  # fail when a file differs from what this would write
 *
 * The other scenarios (`rate-limited`, `offline`, `token-expired`, `token-expiring`) are small hand-written files that `extends` default.
 * Everything is synthetic: made-up people on example domains, made-up code.
 */
import { readFileSync, writeFileSync } from 'node:fs';
import { fileURLToPath, pathToFileURL } from 'node:url';

type Json = Record<string, any>; // eslint-disable-line @typescript-eslint/no-explicit-any

const DIR = fileURLToPath(new URL('../mocks/scenarios/', import.meta.url));
/** Open PRs added per repo in `large-queue`. */
export const BULK_PER_REPO = 50;

const clone = <T>(v: T): T => JSON.parse(JSON.stringify(v)) as T;
const iso = (ms: number): string => new Date(ms).toISOString().replace(/\.\d{3}Z$/, 'Z');
const KINDS = ['fix', 'feature', 'chore', 'docs', 'refactor'] as const;
const SUBJECTS = ['retry handling', 'date parsing', 'cache keys', 'form validation', 'logging', 'pagination', 'feature flags', 'error pages', 'export format', 'rounding', 'timeouts', 'permissions'];
const LANG: Record<string, { dir: string; ext: string }> = {
  'web-app': { dir: 'src/bulk', ext: 'ts' },
  'billing-api': { dir: 'src/Billing/Bulk', ext: 'cs' },
  jobs: { dir: 'jobs/bulk', ext: 'py' },
};

/** The default scenario with every PR taken out: the same people, orgs, teams and repos, and nothing waiting. */
export function emptyOrg(base: Json): Json {
  const s = clone(base);
  s['name'] = 'empty-org';
  for (const r of s['repos']) delete r['prs'];
  for (const p of s['ado']['projects']) for (const r of p['repos']) delete r['prs'];
  s['engine']['scripts'] = [];
  return s;
}

/** The default scenario plus `perRepo` open PRs on every repo of both platforms, from the people already in it. */
export function largeQueue(base: Json, perRepo = BULK_PER_REPO): Json {
  const s = clone(base);
  s['name'] = 'large-queue';
  const now = Date.parse(s['now']);
  const logins: string[] = s['users'].filter((u: Json) => !u['login'].endsWith('[bot]')).map((u: Json) => u['login']);

  s['repos'].forEach((repo: Json, ri: number) => {
    const lang = LANG[repo['name']] ?? { dir: 'src/bulk', ext: 'ts' };
    const teams: string[] = s['orgs'].find((o: Json) => o['login'] === repo['org'])['teams'].map((t: Json) => t['slug']);
    for (let i = 0; i < perRepo; i++) {
      const n = 1000 + ri * 1000 + i;
      const when = now - (i + 1) * 47 * 60_000;
      const author = logins[(i + ri) % logins.length] as string;
      const kind = KINDS[i % KINDS.length] as string;
      const subject = SUBJECTS[(i + ri) % SUBJECTS.length] as string;
      const pr: Json = {
        number: n,
        title: `${kind[0]?.toUpperCase()}${kind.slice(1)}: ${subject} (${n})`,
        body: `Synthetic PR ${n} for the large queue.`,
        author,
        draft: i % 11 === 0,
        headRef: `bulk/${repo['name']}-${n}`,
        createdAt: iso(when),
        updatedAt: iso(when + 20 * 60_000),
        labels: i % 3 === 0 ? [kind] : [],
        requestedReviewers: i % 4 === 0 ? ['priya-raman'].filter((l) => l !== author) : [],
        requestedTeams: i % 5 === 0 && teams.length > 0 ? [teams[i % teams.length] as string] : [],
        files: Array.from({ length: 1 + (i % 4) }, (_, f) => ({
          filename: `${lang.dir}/${subject.replace(/ /g, '-')}-${n}-${f}.${lang.ext}`,
          status: f === 0 ? 'added' : 'modified',
          additions: 5 + ((i * 7 + f * 3) % 60),
          deletions: f === 0 ? 0 : (i + f) % 9,
        })),
      };
      // Every third PR has a failing or running check, so the queue has something to rank on.
      if (i % 3 === 1) pr['checks'] = [{ name: 'build', status: 'completed', conclusion: i % 6 === 1 ? 'failure' : 'success', startedAt: iso(when + 60_000), completedAt: iso(when + 300_000) }];
      repo['prs'] = [...(repo['prs'] ?? []), pr];
    }
  });

  const identities: string[] = s['ado']['identities'].filter((x: Json) => x['type'] !== 'service').map((x: Json) => x['key']);
  let id = 3000;
  for (const project of s['ado']['projects']) {
    const teamNames: string[] = project['teams'].map((t: Json) => t['name']);
    project['repos'].forEach((repo: Json, ri: number) => {
      const lang = LANG[repo['name']] ?? { dir: 'src/bulk', ext: 'ts' };
      for (let i = 0; i < perRepo; i++) {
        const n = id++;
        const when = now - (i + 1) * 53 * 60_000;
        const creator = identities[(i + ri) % identities.length] as string;
        const subject = SUBJECTS[(i + ri + 3) % SUBJECTS.length] as string;
        const reviewers: Json[] = [];
        if (i % 4 === 0) reviewers.push({ identity: 'priya-raman', isRequired: i % 8 === 0 });
        if (i % 5 === 0 && teamNames.length > 0) reviewers.push({ identity: teamNames[i % teamNames.length] });
        repo['prs'] = [
          ...(repo['prs'] ?? []),
          {
            id: n,
            title: `${KINDS[i % KINDS.length]}: ${subject} (${n})`,
            description: `Synthetic PR ${n} for the large queue.`,
            createdBy: creator,
            isDraft: i % 11 === 0,
            sourceBranch: `bulk/${repo['name']}-${n}`,
            creationDate: iso(when),
            mergeStatus: 'succeeded',
            reviewers: reviewers.filter((r) => r['identity'] !== creator),
            iterations: [{
              createdDate: iso(when),
              reason: 'create',
              changes: Array.from({ length: 1 + (i % 4) }, (_, f) => ({ path: `/${lang.dir}/${subject.replace(/ /g, '-')}-${n}-${f}.${lang.ext}`, changeType: f === 0 ? 'add' : 'edit' })),
            }],
          },
        ];
      }
    });
  }
  return s;
}

export function derivedScenarios(base: Json): Record<string, Json> {
  return { 'empty-org': emptyOrg(base), 'large-queue': largeQueue(base) };
}

/** Two-space JSON, with each PR (four levels down) on one line so a few hundred of them stay readable and small. */
function render(v: unknown, depth = 0): string {
  if (typeof v !== 'object' || v === null || depth >= 4) return JSON.stringify(v);
  const pad = '  '.repeat(depth + 1);
  const end = '  '.repeat(depth);
  if (Array.isArray(v)) return v.length === 0 ? '[]' : `[\n${v.map((x) => `${pad}${render(x, depth + 1)}`).join(',\n')}\n${end}]`;
  const entries = Object.entries(v);
  return entries.length === 0 ? '{}' : `{\n${entries.map(([k, x]) => `${pad}${JSON.stringify(k)}: ${render(x, depth + 1)}`).join(',\n')}\n${end}}`;
}

export function main(argv: readonly string[], dir: string = DIR): number {
  const check = argv.includes('--check');
  const base = JSON.parse(readFileSync(`${dir}default.json`, 'utf8')) as Json;
  let stale = 0;
  for (const [name, json] of Object.entries(derivedScenarios(base))) {
    const file = `${dir}${name}.json`;
    const want = `${render(json)}\n`;
    let have: string | undefined;
    try {
      have = readFileSync(file, 'utf8');
    } catch {
      have = undefined;
    }
    if (have === want) continue;
    if (check) {
      process.stderr.write(`${name}.json is out of date: run npm run mocks:build\n`);
      stale += 1;
    } else {
      writeFileSync(file, want);
      process.stdout.write(`wrote mocks/scenarios/${name}.json\n`);
    }
  }
  return stale === 0 ? 0 : 1;
}

if (process.argv[1] !== undefined && import.meta.url === pathToFileURL(process.argv[1]).href) process.exit(main(process.argv.slice(2)));
