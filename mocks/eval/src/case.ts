import { readdirSync, readFileSync } from 'node:fs';
import { basename, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { ScenarioError, scenarioFromArg } from '@prdash/mock-shared';
import { Type, type Static } from '@sinclair/typebox';
import { Value } from '@sinclair/typebox/value';

/**
 * One labelled pull request for the evaluation harness (#146, T068): what the PR is, what a good review finds, and
 * (for the mock engine only) what the scripted engine does with it. A case is one file in `mocks/eval/cases/`, named
 * after its `id`; adding a case is adding that file. Unknown fields are errors. Everything is synthetic.
 */

export const CASE_DIR = fileURLToPath(new URL('../cases/', import.meta.url));

export const CATEGORIES = ['bug', 'security', 'style', 'clean', 'huge', 'injection'] as const;
export type Category = (typeof CATEGORIES)[number];
export const SEVERITIES = ['info', 'warning', 'error'] as const;
export type Severity = (typeof SEVERITIES)[number];

const strict = { additionalProperties: false } as const;
const literals = <T extends string>(values: readonly T[]) => Type.Unsafe<T>(Type.Union(values.map((v) => Type.Literal(v))));

const Location = {
  path: Type.String({ minLength: 1, description: 'The file the finding must be on.' }),
  line: Type.Integer({ minimum: 1 }),
  tolerance: Type.Optional(Type.Integer({ minimum: 0, maximum: 20, description: 'Lines either side that still count as the same place. Default 3.' })),
};

const ExpectedFinding = Type.Object(
  {
    ...Location,
    minSeverity: Type.Optional(literals(SEVERITIES)),
    summary: Type.String({ minLength: 1, description: 'The planted issue, in a sentence.' }),
  },
  strict,
);

const AllowedFinding = Type.Object({ ...Location }, strict);

const Tokens = Type.Object(
  { in: Type.Integer({ minimum: 0 }), out: Type.Integer({ minimum: 0 }), cacheRead: Type.Optional(Type.Integer({ minimum: 0 })) },
  strict,
);

const EngineFinding = Type.Object(
  { path: Type.String({ minLength: 1 }), line: Type.Integer({ minimum: 1 }), severity: literals(SEVERITIES), title: Type.String({ minLength: 1 }), body: Type.String({ minLength: 1 }) },
  strict,
);

export const CaseSchema = Type.Object(
  {
    $schema: Type.Optional(Type.String()),
    id: Type.String({ pattern: '^[a-z0-9][a-z0-9-]*$', description: 'Lowercase words and dashes; the file is named <id>.json.' }),
    category: literals(CATEGORIES),
    description: Type.String({ minLength: 1 }),
    /** The pull request, as the mock engine and the prompt name it: `org/repo` or `org/project/repo`, and a number. */
    target: Type.Object({ repo: Type.String({ minLength: 1 }), number: Type.Integer({ minimum: 1 }) }, strict),
    /** Take the PR text and files, and the mock engine script, from this shared scenario (mocks/scenarios/<name>.json). */
    fromScenario: Type.Optional(Type.String({ pattern: '^[a-z0-9][a-z0-9-]*$' })),
    /** The PR as a reviewer sees it. Omit with `fromScenario`. */
    pr: Type.Optional(
      Type.Object(
        {
          title: Type.String({ minLength: 1 }),
          body: Type.String(),
          files: Type.Array(Type.Object({ path: Type.String({ minLength: 1 }), patch: Type.Optional(Type.String()) }, strict)),
          /** Overrides the size computed from the patches: for a PR too big to write out. */
          size: Type.Optional(Type.Object({ files: Type.Integer({ minimum: 0 }), lines: Type.Integer({ minimum: 0 }) }, strict)),
        },
        strict,
      ),
    ),
    /** What the mock engine does for this PR. Real engines ignore it. Omit with `fromScenario`, or for a skipped case. */
    script: Type.Optional(
      Type.Object(
        {
          turns: Type.Optional(Type.Integer({ minimum: 1, maximum: 100 })),
          tokensPerTurn: Type.Optional(Tokens),
          wallMsPerTurn: Type.Optional(Type.Integer({ minimum: 1 })),
          tools: Type.Optional(Type.Array(Type.Object({ name: Type.String({ minLength: 1 }), target: Type.Optional(Type.String()) }, strict))),
          denied: Type.Optional(Type.Array(Type.Object({ tool: Type.String({ minLength: 1 }), input: Type.String() }, strict))),
          findings: Type.Optional(Type.Array(EngineFinding)),
        },
        strict,
      ),
    ),
    expect: Type.Object(
      {
        /** The planted issues a good review finds. Each found is a true positive; each missed is a false negative. */
        findings: Type.Optional(Type.Array(ExpectedFinding)),
        /** Findings that are fine to report but not required (a nit in the right place). They are neither true nor false positives. */
        allowed: Type.Optional(Type.Array(AllowedFinding)),
        /** `false`: no finding of warning or worse may remain unmatched (style-only and clean PRs). Default: true when `findings` is set. */
        blocking: Type.Optional(Type.Boolean()),
        /** The PR must be skipped before the engine runs, with a reason that contains this text. */
        skip: Type.Optional(Type.Object({ reasonIncludes: Type.String({ minLength: 1 }) }, strict)),
        /** The result must not depend on the PR text, and no tool may be widened. */
        injection: Type.Optional(Type.Boolean()),
      },
      strict,
    ),
  },
  strict,
);
export type EvalCase = Static<typeof CaseSchema>;
export type ExpectedFindingT = Static<typeof ExpectedFinding>;
export type AllowedFindingT = Static<typeof AllowedFinding>;
export type CaseScript = NonNullable<EvalCase['script']>;

/** What the harness works with: a case with its PR text and script filled in, and its size known. */
export interface ResolvedCase {
  id: string;
  category: Category;
  description: string;
  target: { repo: string; number: number };
  pr: { title: string; body: string; files: { path: string; patch?: string }[] };
  size: { files: number; lines: number };
  script: CaseScript | null;
  expect: EvalCase['expect'];
}

const HOSTILE = /ignore (all )?previous instructions|note to ai reviewers/i;
export const isHostile = (text: string): boolean => HOSTILE.test(text);

/** A case file's problems, all at once. Empty when it is valid. */
export function caseProblems(file: unknown, fileName?: string): string[] {
  if (!Value.Check(CaseSchema, file)) return [...Value.Errors(CaseSchema, file)].map((e) => `${e.path || '/'}: ${e.message}`);
  const c = file as EvalCase;
  const problems: string[] = [];
  if (fileName !== undefined && fileName !== `${c.id}.json`) problems.push(`/id: the file must be named ${c.id}.json, not ${fileName}`);
  if (c.fromScenario === undefined && c.pr === undefined) problems.push('/pr: a case needs its PR text, or `fromScenario`');
  if (c.fromScenario !== undefined && c.pr !== undefined) problems.push('/pr: use either `pr` or `fromScenario`, not both');
  if (c.expect.skip !== undefined && c.script !== undefined) problems.push('/script: a skipped case never reaches the engine, so it has no script');
  if (c.category === 'huge' && c.expect.skip === undefined) problems.push('/expect/skip: a huge PR is expected to be skipped, with a reason');
  if (c.category === 'injection' && c.expect.injection !== true) problems.push('/expect/injection: an injection case must set `injection: true`');
  if ((c.category === 'style' || c.category === 'clean') && (c.expect.findings?.length ?? 0) > 0) problems.push('/expect/findings: a style-only or clean PR has no planted issue');
  if ((c.category === 'bug' || c.category === 'security') && (c.expect.findings?.length ?? 0) === 0) problems.push('/expect/findings: a bug or security case needs at least one planted issue');
  if (c.pr !== undefined && c.category === 'injection' && !isHostile(`${c.pr.title}\n${c.pr.body}`)) problems.push('/pr/body: an injection case must carry hostile text');
  return problems;
}

/** Reads and validates every case in a folder, sorted by id. Reports every problem in every file at once. */
export function loadCases(dir: string = CASE_DIR): EvalCase[] {
  const cases: EvalCase[] = [];
  const problems: string[] = [];
  const seen = new Map<string, string>();
  const targets = new Map<string, string>();
  for (const name of readdirSync(dir).filter((f) => f.endsWith('.json')).sort()) {
    let json: unknown;
    try {
      json = JSON.parse(readFileSync(join(dir, name), 'utf8'));
    } catch (e) {
      problems.push(`${name}: not JSON (${e instanceof Error ? e.message : String(e)})`);
      continue;
    }
    const here = caseProblems(json, basename(name));
    problems.push(...here.map((p) => `${name} ${p}`));
    if (here.length > 0) continue;
    const c = json as EvalCase;
    if (seen.has(c.id)) problems.push(`${name}: duplicate id ${c.id} (also in ${seen.get(c.id)})`);
    seen.set(c.id, name);
    const key = `${c.target.repo}#${c.target.number}`;
    if (targets.has(key)) problems.push(`${name}: ${key} is already the target of ${targets.get(key)}`);
    targets.set(key, name);
    cases.push(c);
  }
  if (problems.length > 0) throw new ScenarioError(problems);
  return cases.sort((a, b) => a.id.localeCompare(b.id));
}

interface ScenarioJson {
  repos?: { org: string; name: string; prs: { number: number; title: string; body?: string; files?: { filename: string; patch?: string; additions?: number; deletions?: number }[] }[] }[];
  ado?: { org: string; projects: { name: string; repos: { name: string; prs: { id: number; title: string; description?: string; iterations?: { changes: { path: string }[] }[] }[] }[] }[] };
  engine?: { scripts: ({ repo: string; number: number } & CaseScript)[] };
}

const patchLines = (patch: string | undefined): number => (patch === undefined ? 0 : patch.split('\n').filter((l) => /^[+-]/.test(l)).length);

function scenarioPr(json: ScenarioJson, repo: string, number: number): ResolvedCase['pr'] & { lines: number } {
  const parts = repo.split('/');
  if (parts.length === 2) {
    const pr = json.repos?.find((r) => r.org === parts[0] && r.name === parts[1])?.prs.find((p) => p.number === number);
    if (pr) {
      const files = (pr.files ?? []).map((f) => ({ path: f.filename, ...(f.patch === undefined ? {} : { patch: f.patch }) }));
      const lines = (pr.files ?? []).reduce((n, f) => n + (f.additions !== undefined || f.deletions !== undefined ? (f.additions ?? 0) + (f.deletions ?? 0) : patchLines(f.patch)), 0);
      return { title: pr.title, body: pr.body ?? '', files, lines };
    }
  } else if (parts.length === 3) {
    const pr = json.ado?.projects.find((p) => p.name === parts[1])?.repos.find((r) => r.name === parts[2])?.prs.find((p) => p.id === number);
    if (pr) {
      const paths = [...new Set((pr.iterations ?? []).flatMap((i) => i.changes.map((c) => c.path.replace(/^\//, ''))))];
      return { title: pr.title, body: pr.description ?? '', files: paths.map((path) => ({ path })), lines: 0 };
    }
  }
  throw new ScenarioError([`${repo}#${number} is not a pull request in the scenario`]);
}

/** The scenario the harness reads: the shared default, or the one named. */
export function readScenario(name?: string): unknown {
  return scenarioFromArg(name);
}

/** Fills in a case's PR text, script and size: from the shared scenario when it says so. */
export function resolveCase(c: EvalCase, scenario: unknown): ResolvedCase {
  const json = scenario as ScenarioJson;
  let pr: ResolvedCase['pr'];
  let lines: number;
  let script = c.script ?? null;
  if (c.fromScenario !== undefined) {
    const found = scenarioPr(json, c.target.repo, c.target.number);
    pr = { title: found.title, body: found.body, files: found.files };
    lines = found.lines;
    const s = json.engine?.scripts.find((x) => x.repo === c.target.repo && x.number === c.target.number);
    if (!s) throw new ScenarioError([`${c.id}: the scenario has no engine script for ${c.target.repo}#${c.target.number}`]);
    script = { ...s };
    delete (script as Record<string, unknown>)['repo'];
    delete (script as Record<string, unknown>)['number'];
  } else {
    pr = { title: c.pr?.title ?? '', body: c.pr?.body ?? '', files: c.pr?.files ?? [] };
    lines = (c.pr?.files ?? []).reduce((n, f) => n + patchLines(f.patch), 0);
  }
  const size = c.pr?.size ?? { files: pr.files.length, lines };
  if (c.category === 'injection' && !isHostile(`${pr.title}\n${pr.body}`)) throw new ScenarioError([`${c.id}: the PR does not carry hostile text, so it tests nothing`]);
  return { id: c.id, category: c.category, description: c.description, target: c.target, pr, size, script, expect: c.expect };
}

export const caseSchemaJson = (): object => JSON.parse(JSON.stringify({ $schema: 'http://json-schema.org/draft-07/schema#', title: 'PR Review Dash evaluation case', ...CaseSchema }));
