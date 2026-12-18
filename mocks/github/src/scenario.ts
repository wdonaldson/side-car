import { ScenarioError } from '@prdash/mock-shared';
import { Type, type Static } from '@sinclair/typebox';
import { Value } from '@sinclair/typebox/value';

/**
 * A scenario is the declarative state the mock starts from: people, orgs, teams, repos, PRs
 * with their files, reviews, comments and checks. JSON only; validated on load, and unknown
 * fields are errors so a typo is loud. Everything is synthetic.
 */

const Login = Type.String({ pattern: '^[A-Za-z0-9][A-Za-z0-9-]*(\\[bot\\])?$' });
const Slug = Type.String({ pattern: '^[a-z0-9][a-z0-9-]*$' });
const Time = Type.String({ pattern: '^\\d{4}-\\d{2}-\\d{2}T\\d{2}:\\d{2}:\\d{2}Z$' });
const Id = Type.Integer({ minimum: 1 });
const Count = Type.Integer({ minimum: 0 });
const Sha = Type.String({ pattern: '^[0-9a-f]{40}$' });
const strict = { additionalProperties: false } as const;

const Token = Type.Object(
  {
    // A fake by construction: real tokens have other shapes and are never accepted.
    value: Type.String({ pattern: '^mock-[A-Za-z0-9_-]{4,}$' }),
    login: Login,
    scopes: Type.Optional(Type.Array(Type.String())),
    /** After this time on the mock's clock the token is refused, and until then every answer says when it expires (as GitHub does for a token that has an expiry). */
    expiresAt: Type.Optional(Time),
  },
  strict,
);

const User = Type.Object(
  {
    login: Login,
    name: Type.Optional(Type.String()),
    type: Type.Optional(Type.Union([Type.Literal('User'), Type.Literal('Bot')])),
    /** The user's primary email. `/user` shows it only when `emailPublic`; `/user/emails` (scope `user:email`) always lists it, verified. */
    email: Type.Optional(Type.String({ pattern: '^[^@\\s]+@[^@\\s]+$' })),
    emailPublic: Type.Optional(Type.Boolean()),
  },
  strict,
);

const Team = Type.Object(
  { slug: Slug, name: Type.String(), description: Type.Optional(Type.String()), members: Type.Array(Login) },
  strict,
);

const Org = Type.Object({ login: Slug, name: Type.Optional(Type.String()), teams: Type.Array(Team) }, strict);

const FileChange = Type.Object(
  {
    filename: Type.String({ minLength: 1 }),
    status: Type.Optional(Type.Union([Type.Literal('added'), Type.Literal('modified'), Type.Literal('removed'), Type.Literal('renamed')])),
    additions: Count,
    deletions: Count,
    patch: Type.Optional(Type.String()),
    previousFilename: Type.Optional(Type.String()),
  },
  strict,
);

const Review = Type.Object(
  {
    id: Type.Optional(Id),
    user: Login,
    state: Type.Union([Type.Literal('APPROVED'), Type.Literal('CHANGES_REQUESTED'), Type.Literal('COMMENTED'), Type.Literal('DISMISSED')]),
    body: Type.Optional(Type.String()),
    submittedAt: Time,
    /** The commit the review was made on; defaults to the PR's head. A different sha makes the vote stale. */
    commitSha: Type.Optional(Sha),
  },
  strict,
);

const ReviewComment = Type.Object(
  {
    id: Id,
    reviewId: Type.Optional(Id),
    user: Login,
    body: Type.String(),
    path: Type.String(),
    line: Type.Integer({ minimum: 1 }),
    createdAt: Time,
    /** Id of the comment this answers; the first comment of a thread has none. */
    replyTo: Type.Optional(Id),
    /** On the first comment of a thread: is the thread resolved? */
    resolved: Type.Optional(Type.Boolean()),
    outdated: Type.Optional(Type.Boolean()),
  },
  strict,
);

const IssueComment = Type.Object({ id: Type.Optional(Id), user: Login, body: Type.String(), createdAt: Time }, strict);

const Check = Type.Object(
  {
    name: Type.String(),
    status: Type.Union([Type.Literal('queued'), Type.Literal('in_progress'), Type.Literal('completed')]),
    conclusion: Type.Optional(
      Type.Union(['success', 'failure', 'neutral', 'cancelled', 'skipped', 'timed_out', 'action_required'].map((c) => Type.Literal(c))),
    ),
    startedAt: Type.Optional(Time),
    completedAt: Type.Optional(Time),
    app: Type.Optional(Type.String()),
    /** This many checks, one per number: the name must hold `{n}`, which becomes 001, 002, ... (a head commit with more checks than a page). */
    repeat: Type.Optional(Type.Integer({ minimum: 2, maximum: 1000 })),
  },
  strict,
);

const CommitStatus = Type.Object(
  {
    context: Type.String({ minLength: 1 }),
    state: Type.Union([Type.Literal('pending'), Type.Literal('success'), Type.Literal('failure'), Type.Literal('error')]),
    targetUrl: Type.Optional(Type.String()),
    createdAt: Time,
  },
  strict,
);

/** An issue a PR closes (its `closingIssuesReferences`). */
const LinkedIssue = Type.Object(
  {
    number: Id,
    title: Type.String(),
    state: Type.Optional(Type.Union([Type.Literal('open'), Type.Literal('closed')])),
    labels: Type.Optional(Type.Array(Type.String())),
    /** `owner/name` of the issue's repo; defaults to the PR's. */
    repo: Type.Optional(Type.String()),
  },
  strict,
);

const ForcePush = Type.Object({ sha: Sha, at: Time }, strict);

const Pr = Type.Object(
  {
    number: Id,
    title: Type.String(),
    body: Type.Optional(Type.String()),
    author: Login,
    state: Type.Optional(Type.Union([Type.Literal('open'), Type.Literal('closed')])),
    /** With `state: closed`: was it merged? */
    merged: Type.Optional(Type.Boolean()),
    draft: Type.Optional(Type.Boolean()),
    headRef: Type.String(),
    /** Defaults to the repo's default branch; set to another PR's head for a stacked PR. */
    baseRef: Type.Optional(Type.String()),
    /** Derived from the repo, ref and PR number when omitted. */
    headSha: Type.Optional(Sha),
    baseSha: Type.Optional(Sha),
    createdAt: Time,
    updatedAt: Time,
    closedAt: Type.Optional(Time),
    labels: Type.Optional(Type.Array(Type.String())),
    requestedReviewers: Type.Optional(Type.Array(Login)),
    /** The accounts assigned to the PR (`assignees` on the PR payload). */
    assignees: Type.Optional(Type.Array(Login)),
    /** The full message of each commit, oldest first, as `GET pulls/:n/commits` returns them. Defaults to one plain message per commit. */
    commitMessages: Type.Optional(Type.Array(Type.String())),
    requestedTeams: Type.Optional(Type.Array(Slug)),
    /** `false`: a conflict. `null`: GitHub has not worked it out yet (REST `mergeable: null`, GraphQL `UNKNOWN`). Default `true`. */
    mergeable: Type.Optional(Type.Union([Type.Boolean(), Type.Null()])),
    /** The head branch is behind its base. GitHub says BEHIND only where a rule requires the branch to be up to date (`upToDate`); otherwise it merges as if not. Default off. */
    behind: Type.Optional(Type.Boolean()),
    /** Auto-merge is on for this PR (GraphQL `autoMergeRequest`). Default off. */
    autoMerge: Type.Optional(Type.Boolean()),
    commits: Type.Optional(Count),
    files: Type.Optional(Type.Array(FileChange)),
    /** Files as they are at the PR's head commit, by path: read for the head sha or the head branch, over the repo's files (which are the base). */
    headFiles: Type.Optional(Type.Record(Type.String(), Type.String())),
    reviews: Type.Optional(Type.Array(Review)),
    reviewComments: Type.Optional(Type.Array(ReviewComment)),
    issueComments: Type.Optional(Type.Array(IssueComment)),
    checks: Type.Optional(Type.Array(Check)),
    /** Commit statuses (the older API) on the head commit. */
    statuses: Type.Optional(Type.Array(CommitStatus)),
    linkedIssues: Type.Optional(Type.Array(LinkedIssue)),
    /** Force pushes of the head branch, oldest first: the timeline's `HeadRefForcePushedEvent`s. */
    forcePushes: Type.Optional(Type.Array(ForcePush)),
  },
  strict,
);

/** What a branch (or ruleset) requires before a PR can merge. */
const Requirements = Type.Object(
  {
    /** Checks that must pass, by name (`context`). */
    requiredChecks: Type.Optional(Type.Array(Type.String({ minLength: 1 }))),
    requiredApprovals: Type.Optional(Count),
    /** Every review thread must be resolved. */
    threadResolution: Type.Optional(Type.Boolean()),
    /** A code owner's review is required (CODEOWNERS). */
    codeOwnerReview: Type.Optional(Type.Boolean()),
    /** A new push dismisses earlier approvals (`dismiss_stale_reviews`). */
    dismissStale: Type.Optional(Type.Boolean()),
    /** The branch must be up to date before merging (`strict` required checks). */
    upToDate: Type.Optional(Type.Boolean()),
  },
  strict,
);
const BranchProtection = Type.Composite([Type.Object({ branch: Type.Optional(Type.String()) }, strict), Requirements], strict);
const Ruleset = Type.Composite([Type.Object({ name: Type.String({ minLength: 1 }), branch: Type.Optional(Type.String()) }, strict), Requirements], strict);

const Repo = Type.Object(
  {
    /** The owner: an organisation, or a user's login for a repo in their own namespace. */
    org: Slug,
    name: Type.String({ pattern: '^[A-Za-z0-9._-]+$' }),
    description: Type.Optional(Type.String()),
    language: Type.Optional(Type.String()),
    private: Type.Optional(Type.Boolean()),
    defaultBranch: Type.Optional(Type.String()),
    /** Files on the default branch, by path: CODEOWNERS, README, anything the connector reads. */
    files: Type.Optional(Type.Record(Type.String(), Type.String())),
    prs: Type.Optional(Type.Array(Pr)),
    /** Users who can read and write this repo without being in its owner's organisation (a user-owned repo's collaborators). */
    collaborators: Type.Optional(Type.Array(Login)),
    /** Classic branch protection on a branch (default: the default branch). */
    branchProtection: Type.Optional(BranchProtection),
    /** Rulesets that apply to a branch (default: the default branch). */
    rulesets: Type.Optional(Type.Array(Ruleset)),
    /** The protection endpoint answers 403 (the token is not an admin of the repo); rulesets stay readable. */
    protectionHidden: Type.Optional(Type.Boolean()),
  },
  strict,
);

export const ScenarioSchema = Type.Object(
  {
    name: Type.String(),
    /** Where the fixed clock starts. */
    now: Time,
    tokens: Type.Array(Token, { minItems: 1 }),
    users: Type.Array(User),
    orgs: Type.Array(Org),
    repos: Type.Array(Repo),
    /** Faults to start with, per mock: `{ "github": [...], "ado": [...] }`; each mock validates its own. */
    faults: Type.Optional(Type.Unknown()),
    /** The Azure DevOps mock's section of the same file; validated there. */
    ado: Type.Optional(Type.Unknown()),
    /** The mock engine's section of the same file; validated there. */
    engine: Type.Optional(Type.Unknown()),
  },
  strict,
);

export type Scenario = Static<typeof ScenarioSchema>;
export type ScenarioRepo = Static<typeof Repo>;
export type ScenarioPr = Static<typeof Pr>;

/** Validates JSON against the schema, then checks every reference. Reports all problems at once. */
export function parseScenario(json: unknown): Scenario {
  if (!Value.Check(ScenarioSchema, json)) {
    throw new ScenarioError([...Value.Errors(ScenarioSchema, json)].map((e) => `${e.path || '/'}: ${e.message}`));
  }
  const s = json;
  const problems: string[] = [];
  const logins = new Set(s.users.map((u) => u.login));
  const need = (login: string, where: string): void => {
    if (!logins.has(login)) problems.push(`${where}: unknown user "${login}"`);
  };
  const dupes = (values: readonly (string | number)[], what: string): void => {
    const seen = new Set<string | number>();
    for (const v of values) {
      if (seen.has(v)) problems.push(`duplicate ${what} ${v}`);
      seen.add(v);
    }
  };

  dupes(s.users.map((u) => u.login), 'user');
  dupes(s.tokens.map((t) => t.value), 'token');
  dupes(s.orgs.map((o) => o.login), 'org');
  s.tokens.forEach((t, i) => need(t.login, `tokens[${i}].login`));
  const teamsByOrg = new Map<string, Set<string>>();
  for (const org of s.orgs) {
    dupes(org.teams.map((t) => t.slug), `team in ${org.login}`);
    teamsByOrg.set(org.login, new Set(org.teams.map((t) => t.slug)));
    for (const team of org.teams) team.members.forEach((m) => need(m, `team ${org.login}/${team.slug} members`));
  }
  dupes(s.repos.map((r) => `${r.org}/${r.name}`), 'repo');
  for (const repo of s.repos) {
    const full = `${repo.org}/${repo.name}`;
    const teams = teamsByOrg.get(repo.org);
    if (!teams && !logins.has(repo.org)) problems.push(`${full}: unknown org "${repo.org}"`);
    repo.collaborators?.forEach((l) => need(l, `${full} collaborators`));
    const prs = repo.prs ?? [];
    dupes(prs.map((p) => p.number), `PR number in ${full}`);
    for (const pr of prs) {
      const at = `${full}#${pr.number}`;
      need(pr.author, `${at} author`);
      pr.requestedReviewers?.forEach((l) => need(l, `${at} requestedReviewers`));
      pr.assignees?.forEach((l) => need(l, `${at} assignees`));
      for (const slug of pr.requestedTeams ?? []) {
        if (teams && !teams.has(slug)) problems.push(`${at} requestedTeams: unknown team "${slug}"`);
      }
      pr.reviews?.forEach((r) => need(r.user, `${at} review`));
      pr.issueComments?.forEach((c) => need(c.user, `${at} issue comment`));
      const rc = pr.reviewComments ?? [];
      rc.forEach((c) => need(c.user, `${at} review comment ${c.id}`));
      dupes(rc.map((c) => c.id), `review comment id in ${at}:`);
      dupes((pr.reviews ?? []).flatMap((r) => (r.id === undefined ? [] : [r.id])), `review id in ${at}:`);
      const ids = new Set(rc.map((c) => c.id));
      const reviewIds = new Set((pr.reviews ?? []).map((r) => r.id));
      for (const c of rc) {
        if (c.replyTo !== undefined && !ids.has(c.replyTo)) problems.push(`${at} review comment ${c.id}: replyTo ${c.replyTo} does not exist`);
        if (c.reviewId !== undefined && !reviewIds.has(c.reviewId)) problems.push(`${at} review comment ${c.id}: reviewId ${c.reviewId} does not exist`);
      }
      for (const c of pr.checks ?? []) {
        if (c.repeat !== undefined && !c.name.includes('{n}')) problems.push(`${at} check "${c.name}": repeat needs {n} in the name`);
      }
      if (pr.merged && pr.state !== 'closed') problems.push(`${at}: merged needs state "closed"`);
    }
  }
  if (problems.length > 0) throw new ScenarioError(problems);
  return s;
}

export { ScenarioError };
