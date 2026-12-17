import { ScenarioError } from '@prdash/mock-shared';
import { Type, type Static } from '@sinclair/typebox';
import { Value } from '@sinclair/typebox/value';

/**
 * The `ado` section of a scenario file. The same file also seeds the GitHub mock (its other
 * top-level keys); the two sections are independent, and `now` is shared. Unknown fields inside
 * `ado` are errors so a typo is loud. Everything is synthetic.
 */

const Key = Type.String({ pattern: '^[A-Za-z0-9][A-Za-z0-9._-]*$' });
const Time = Type.String({ pattern: '^\\d{4}-\\d{2}-\\d{2}T\\d{2}:\\d{2}:\\d{2}Z$' });
const Id = Type.Integer({ minimum: 1 });
const strict = { additionalProperties: false } as const;
const literals = <T extends string | number>(values: readonly T[]) => Type.Union(values.map((v) => Type.Literal(v)));

const Identity = Type.Object(
  { key: Key, displayName: Type.String(), uniqueName: Type.String(), type: Type.Optional(literals(['user', 'service'])) },
  strict,
);

const Token = Type.Object(
  {
    // A fake by construction: real PATs have other shapes and are never accepted.
    value: Type.String({ pattern: '^mock-[A-Za-z0-9_-]{4,}$' }),
    identity: Key,
    /** After this time on the mock's clock the PAT is rejected. */
    expiresAt: Type.Optional(Time),
    /** A PAT without the identity (Graph) read scope: the Graph API answers it 403, the rest works. */
    noGraph: Type.Optional(Type.Boolean()),
    /** A token a command-line login gives out (`az account get-access-token`): accepted only as `Bearer`, and a PAT is accepted only as Basic. */
    bearerOnly: Type.Optional(Type.Boolean()),
  },
  strict,
);

const Team = Type.Object({ name: Type.String(), description: Type.Optional(Type.String()), members: Type.Array(Key), /** Teams and groups of the same project that are members of this one, as `Contributors` holds the project team. */ memberGroups: Type.Optional(Type.Array(Type.String())) }, strict);

const POLICY_TYPES = ['minimum-reviewers', 'required-reviewers', 'build', 'comment-requirements', 'work-item-linking'] as const;
const Policy = Type.Object(
  {
    id: Id,
    type: literals(POLICY_TYPES),
    /** Repository name; omit for every repository in the project. */
    repo: Type.Optional(Type.String()),
    /** Target branch the policy guards, without `refs/heads/`. Default `main`. */
    branch: Type.Optional(Type.String()),
    isBlocking: Type.Optional(Type.Boolean()),
    isEnabled: Type.Optional(Type.Boolean()),
    minimumApproverCount: Type.Optional(Type.Integer({ minimum: 1 })),
    creatorVoteCounts: Type.Optional(Type.Boolean()),
    resetOnSourcePush: Type.Optional(Type.Boolean()),
    /** Identity keys or team names. */
    requiredReviewers: Type.Optional(Type.Array(Type.String())),
    filenamePatterns: Type.Optional(Type.Array(Type.String())),
    buildName: Type.Optional(Type.String()),
    message: Type.Optional(Type.String()),
  },
  strict,
);

const Vote = literals([10, 5, 0, -5, -10]);

const Reviewer = Type.Object(
  {
    /** An identity key, or the name of a team in the project (a group reviewer). */
    identity: Type.String(),
    vote: Type.Optional(Vote),
    isRequired: Type.Optional(Type.Boolean()),
    hasDeclined: Type.Optional(Type.Boolean()),
    isFlagged: Type.Optional(Type.Boolean()),
  },
  strict,
);

const Change = Type.Object(
  { path: Type.String({ pattern: '^/' }), changeType: Type.Optional(literals(['add', 'edit', 'delete', 'rename'])), originalPath: Type.Optional(Type.String()) },
  strict,
);

const Iteration = Type.Object(
  {
    createdDate: Time,
    reason: Type.Optional(literals(['create', 'push', 'forcePush', 'rebase', 'unknown'])),
    description: Type.Optional(Type.String()),
    changes: Type.Optional(Type.Array(Change)),
  },
  strict,
);

const Comment = Type.Object(
  {
    id: Id,
    author: Key,
    content: Type.String(),
    publishedDate: Time,
    parentCommentId: Type.Optional(Id),
    commentType: Type.Optional(literals(['text', 'system', 'codeChange'])),
  },
  strict,
);

const Thread = Type.Object(
  {
    id: Id,
    status: Type.Optional(literals(['active', 'fixed', 'wontFix', 'closed', 'byDesign', 'pending'])),
    /** Where the thread sits; omit for a general PR comment. */
    filePath: Type.Optional(Type.String({ pattern: '^/' })),
    line: Type.Optional(Type.Integer({ minimum: 1 })),
    /** The iteration the thread was written on (1-based): the service reports it as the thread's iteration context. Omit for the latest. */
    iteration: Type.Optional(Type.Integer({ minimum: 1 })),
    comments: Type.Array(Comment, { minItems: 1 }),
    /** Thread properties, as the service keeps them: a vote's system thread carries `CodeReviewThreadType: VoteUpdate` and `CodeReviewVoteResult`. */
    properties: Type.Optional(Type.Record(Type.String(), Type.String())),
  },
  strict,
);

const Status = Type.Object(
  {
    /** The status's name as the service shows it: `genre/name`. */
    name: Type.String({ minLength: 1 }),
    genre: Type.Optional(Type.String()),
    state: literals(['succeeded', 'pending', 'failed', 'error', 'notApplicable', 'notSet']),
    createdDate: Type.Optional(Time),
  },
  strict,
);

const Evaluation = Type.Object(
  {
    policyId: Id,
    status: literals(['approved', 'rejected', 'running', 'queued', 'notApplicable', 'broken']),
    buildId: Type.Optional(Id),
  },
  strict,
);

const Pr = Type.Object(
  {
    /** Unique across the organisation, as in the real service. */
    id: Id,
    title: Type.String(),
    description: Type.Optional(Type.String()),
    createdBy: Key,
    status: Type.Optional(literals(['active', 'abandoned', 'completed'])),
    isDraft: Type.Optional(Type.Boolean()),
    /** Branch names without `refs/heads/`. */
    sourceBranch: Type.String(),
    targetBranch: Type.Optional(Type.String()),
    creationDate: Time,
    closedDate: Type.Optional(Time),
    mergeStatus: Type.Optional(literals(['succeeded', 'conflicts', 'queued', 'notSet', 'rejectedByPolicy', 'failure'])),
    labels: Type.Optional(Type.Array(Type.String())),
    reviewers: Type.Optional(Type.Array(Reviewer)),
    /** None given: one empty iteration at the creation date. */
    iterations: Type.Optional(Type.Array(Iteration)),
    /** The full message of each commit of the PR, oldest first, as `GET pullRequests/:id/commits` lists them (cut at 255 characters, as the real list does). Defaults to one plain message per iteration. */
    commitMessages: Type.Optional(Type.Array(Type.String())),
    /** Files as they are at the PR's source commit, by path (no leading slash): read for the source branch or a source commit, over the repo's files (which are the target). */
    headFiles: Type.Optional(Type.Record(Type.String(), Type.String())),
    threads: Type.Optional(Type.Array(Thread)),
    /** Statuses that outside services (a build system, a scanner) posted to the PR. */
    statuses: Type.Optional(Type.Array(Status)),
    workItems: Type.Optional(Type.Array(Id)),
    /** Scripted policy results; the rest are derived from votes, threads and work items. */
    policyEvaluations: Type.Optional(Type.Array(Evaluation)),
  },
  strict,
);

const Repo = Type.Object(
  {
    name: Type.String({ pattern: '^[A-Za-z0-9._-]+$' }),
    defaultBranch: Type.Optional(Type.String()),
    /** Files on the default branch, by path (no leading slash). */
    files: Type.Optional(Type.Record(Type.String(), Type.String())),
    prs: Type.Optional(Type.Array(Pr)),
  },
  strict,
);

const WorkItem = Type.Object(
  {
    id: Id,
    title: Type.String(),
    state: Type.String(),
    type: Type.Optional(Type.String()),
    priority: Type.Optional(Type.Integer({ minimum: 1, maximum: 4 })),
    tags: Type.Optional(Type.Array(Type.String())),
  },
  strict,
);

const Project = Type.Object(
  {
    name: Type.String(),
    description: Type.Optional(Type.String()),
    teams: Type.Array(Team),
    /** Security groups that are not teams (`Contributors`, `Readers`), seen through the Graph API and the identities. */
    groups: Type.Optional(Type.Array(Team)),
    policies: Type.Array(Policy),
    repos: Type.Array(Repo),
    /** The work items PRs link to; one a PR links to but the project does not list is `not found`, as a deleted one is. */
    workItems: Type.Optional(Type.Array(WorkItem)),
  },
  strict,
);

const Ado = Type.Object(
  {
    /** The organisation (Services) or collection (Server): the first path segment. */
    org: Type.String({ pattern: '^[A-Za-z0-9][A-Za-z0-9._-]*$' }),
    identities: Type.Array(Identity),
    tokens: Type.Array(Token, { minItems: 1 }),
    projects: Type.Array(Project),
  },
  strict,
);

/** The whole scenario file as the ADO mock reads it: other top-level keys belong to other mocks. */
export const AdoScenarioSchema = Type.Object({ name: Type.String(), now: Time, ado: Ado });

export type AdoScenario = Static<typeof AdoScenarioSchema>;
export type AdoPr = Static<typeof Pr>;
export type AdoPolicy = Static<typeof Policy>;
export type AdoWorkItem = Static<typeof WorkItem>;
export type PolicyType = (typeof POLICY_TYPES)[number];

/** Validates the file against the schema, then checks every reference. Reports all problems at once. */
export function parseAdoScenario(json: unknown): AdoScenario {
  if (!Value.Check(AdoScenarioSchema, json)) {
    throw new ScenarioError([...Value.Errors(AdoScenarioSchema, json)].map((e) => `${e.path || '/'}: ${e.message}`));
  }
  const ado = json.ado;
  const problems: string[] = [];
  const dupes = (values: readonly (string | number)[], what: string): void => {
    const seen = new Set<string | number>();
    for (const v of values) {
      if (seen.has(v)) problems.push(`duplicate ${what} ${v}`);
      seen.add(v);
    }
  };
  const keys = new Set(ado.identities.map((i) => i.key));
  const needKey = (key: string, where: string): void => {
    if (!keys.has(key)) problems.push(`${where}: unknown identity "${key}"`);
  };

  dupes(ado.identities.map((i) => i.key), 'identity');
  dupes(ado.tokens.map((t) => t.value), 'token');
  dupes(ado.projects.map((p) => p.name), 'project');
  for (const p of ado.projects) dupes([...p.teams, ...(p.groups ?? [])].map((t) => t.name), `team or group in ${p.name}`);
  ado.tokens.forEach((t, i) => needKey(t.identity, `tokens[${i}].identity`));
  dupes(ado.projects.flatMap((p) => p.policies.map((x) => x.id)), 'policy id');
  dupes(ado.projects.flatMap((p) => p.repos.flatMap((r) => (r.prs ?? []).map((x) => x.id))), 'PR id');

  for (const project of ado.projects) {
    const containers = new Set([...project.teams, ...(project.groups ?? [])].map((t) => t.name));
    for (const t of [...project.teams, ...(project.groups ?? [])]) for (const g of t.memberGroups ?? []) if (!containers.has(g)) problems.push(`${project.name}/${t.name}.memberGroups: unknown team or group "${g}"`);
    const teams = new Set(project.teams.map((t) => t.name));
    const repos = new Set(project.repos.map((r) => r.name));
    const policyIds = new Set(project.policies.map((p) => p.id));
    const reviewerKnown = (name: string): boolean => keys.has(name) || teams.has(name);
    dupes(project.teams.map((t) => t.name), `team in ${project.name}`);
    dupes(project.repos.map((r) => r.name), `repo in ${project.name}`);
    for (const team of project.teams) team.members.forEach((m) => needKey(m, `team ${project.name}/${team.name} members`));
    for (const policy of project.policies) {
      const at = `policy ${policy.id}`;
      if (policy.repo !== undefined && !repos.has(policy.repo)) problems.push(`${at}: unknown repo "${policy.repo}"`);
      for (const r of policy.requiredReviewers ?? []) if (!reviewerKnown(r)) problems.push(`${at}: unknown required reviewer "${r}"`);
    }
    for (const repo of project.repos) {
      for (const pr of repo.prs ?? []) {
        const at = `${project.name}/${repo.name} PR ${pr.id}`;
        needKey(pr.createdBy, `${at} createdBy`);
        for (const r of pr.reviewers ?? []) if (!reviewerKnown(r.identity)) problems.push(`${at} reviewer: unknown identity or team "${r.identity}"`);
        if ((pr.status === 'completed' || pr.status === 'abandoned') && pr.closedDate === undefined) problems.push(`${at}: status ${pr.status} needs closedDate`);
        for (const e of pr.policyEvaluations ?? []) if (!policyIds.has(e.policyId)) problems.push(`${at} policyEvaluations: unknown policy id ${e.policyId}`);
        dupes((pr.threads ?? []).map((t) => t.id), `thread id in ${at}:`);
        for (const t of pr.threads ?? []) {
          const ids = new Set(t.comments.map((c) => c.id));
          dupes(t.comments.map((c) => c.id), `comment id in ${at} thread ${t.id}:`);
          for (const c of t.comments) {
            needKey(c.author, `${at} thread ${t.id} comment ${c.id} author`);
            if (c.parentCommentId !== undefined && !ids.has(c.parentCommentId)) problems.push(`${at} thread ${t.id} comment ${c.id}: parentCommentId ${c.parentCommentId} does not exist`);
          }
          if (t.line !== undefined && t.filePath === undefined) problems.push(`${at} thread ${t.id}: line needs filePath`);
          if (t.iteration !== undefined && t.iteration > Math.max(1, (pr.iterations ?? []).length)) problems.push(`${at} thread ${t.id}: iteration ${t.iteration} does not exist`);
        }
      }
    }
  }
  if (problems.length > 0) throw new ScenarioError(problems);
  return json;
}

export { ScenarioError };
