import { ScenarioError } from '@prdash/mock-shared';
import { Type, type Static } from '@sinclair/typebox';
import { Value } from '@sinclair/typebox/value';

/**
 * The `engine` section of the shared scenario file (mocks/scenarios/default.json). The GitHub and Azure DevOps
 * mocks read the other sections of the same file and ignore this one. Unknown fields are errors so a typo is
 * loud, and a finding can carry only the finding fields: a script cannot smuggle in a tool, a setting or a post.
 * Everything is synthetic.
 */

/** The scripted ways a run can go wrong (issue #146). Anything else is a clean run. */
export const ENGINE_FAILURES = ['timeout', 'silence', 'usage-limit', 'malformed', 'refusal', 'error', 'transient-error'] as const;
export type EngineFailure = (typeof ENGINE_FAILURES)[number];

const strict = { additionalProperties: false } as const;
const literals = <T extends string>(values: readonly T[]) => Type.Union(values.map((v) => Type.Literal(v)));

export const FindingSchema = Type.Object(
  {
    path: Type.String({ minLength: 1 }),
    line: Type.Integer({ minimum: 1 }),
    severity: literals(['info', 'warning', 'error']),
    title: Type.String({ minLength: 1 }),
    body: Type.String({ minLength: 1 }),
  },
  strict,
);
export type Finding = Static<typeof FindingSchema>;

const Tokens = Type.Object(
  { in: Type.Integer({ minimum: 0 }), out: Type.Integer({ minimum: 0 }), cacheRead: Type.Optional(Type.Integer({ minimum: 0 })) },
  strict,
);

const ScriptSchema = Type.Object(
  {
    /** `org/repo` for GitHub, `org/project/repo` for Azure DevOps. */
    repo: Type.String({ minLength: 1 }),
    number: Type.Integer({ minimum: 1 }),
    /** Omit for a run that ends with `findings`. */
    failure: Type.Optional(literals(ENGINE_FAILURES)),
    findings: Type.Optional(Type.Array(FindingSchema)),
    turns: Type.Optional(Type.Integer({ minimum: 1, maximum: 100 })),
    tokensPerTurn: Type.Optional(Tokens),
    wallMsPerTurn: Type.Optional(Type.Integer({ minimum: 1 })),
    /** Tool uses the run reports, spread over its turns. Read-only tools only, like the real sandbox. */
    tools: Type.Optional(Type.Array(Type.Object({ name: Type.String({ minLength: 1 }), target: Type.Optional(Type.String()) }, strict))),
    /** Tool attempts the sandbox refuses; each is surfaced as a `denied` event (a likely injection). */
    denied: Type.Optional(Type.Array(Type.Object({ tool: Type.String({ minLength: 1 }), input: Type.String() }, strict))),
    /** The message of an `error`, or the text of a `refusal`. */
    message: Type.Optional(Type.String({ minLength: 1 })),
    /** For `usage-limit`: how long after the mock clock's now the plan resets; null when the reset is unknown. */
    resetsInMs: Type.Optional(Type.Union([Type.Integer({ minimum: 0 }), Type.Null()])),
  },
  strict,
);
export type Script = Static<typeof ScriptSchema>;

const EngineSectionSchema = Type.Object(
  {
    /** The model name reported in usage. */
    model: Type.String({ minLength: 1 }),
    /** Pause per turn, so a dev:mock run shows progress. Tests inject a sleep and pass 0. */
    stepMs: Type.Optional(Type.Integer({ minimum: 0 })),
    /** List price in micro-dollars per million tokens. Cache reads are priced at a tenth of input. */
    rates: Type.Object({ inMicrosPerMTok: Type.Integer({ minimum: 0 }), outMicrosPerMTok: Type.Integer({ minimum: 0 }) }, strict),
    /** Default for a `usage-limit` script that does not say. */
    usageLimitResetsInMs: Type.Optional(Type.Integer({ minimum: 0 })),
    scripts: Type.Array(ScriptSchema),
  },
  strict,
);

const FileSchema = Type.Object({ engine: EngineSectionSchema });

export type EngineScenario = Static<typeof EngineSectionSchema>;

export { ScenarioError };

/** The key a script is stored under: `repo#number`. */
export const targetKey = (repo: string, number: number): string => `${repo}#${number}`;

/** The line the runner's prompt builder puts in the prompt so the mock engine knows which PR it reviews. */
export const targetLine = (repo: string, number: number): string => `Pull request: ${targetKey(repo, number)}`;

/** Reads the target out of a prompt. A prompt with no target line has none. Nothing else in the prompt is read. */
export function parseTarget(promptText: string): { repo: string; number: number } | null {
  const m = /^Pull request: (.+)#(\d+)\s*$/m.exec(promptText);
  return m?.[1] !== undefined && m[2] !== undefined ? { repo: m[1], number: Number(m[2]) } : null;
}

/** Validates the whole scenario file's `engine` section and returns it. Reports every problem at once. */
export function parseEngineScenario(file: unknown): EngineScenario {
  if (!Value.Check(FileSchema, file)) {
    throw new ScenarioError([...Value.Errors(FileSchema, file)].map((e) => `${e.path || '/'}: ${e.message}`));
  }
  const { engine } = file;
  const problems: string[] = [];
  const seen = new Set<string>();
  for (const s of engine.scripts) {
    const key = targetKey(s.repo, s.number);
    if (seen.has(key)) problems.push(`/engine/scripts: duplicate script for ${key}`);
    seen.add(key);
  }
  if (problems.length > 0) throw new ScenarioError(problems);
  return engine;
}
