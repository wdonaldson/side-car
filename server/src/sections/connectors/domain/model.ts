import type { InvolvementHit, OwnershipRule, PullRequestDetail, TeamDto } from '@prdash/contracts';
import { Type, type Static, type TSchema } from '@sinclair/typebox';
import { Value } from '@sinclair/typebox/value';

/**
 * The platform-neutral PR model as data (`packages/contracts/src/source-connector.ts`, F01 T001). A connector maps a
 * platform response to these shapes and validates the result here before handing it on, so a platform quirk fails at the
 * connector with the path of the bad field, not in sync or in a view. Objects are closed: a field the contract does not
 * name (a platform's `node_id`, say) is refused rather than passed on.
 *
 * Text from a PR (title, body, comments) is untrusted. It is validated as a string and never altered, and a failure names the
 * path and the rule, never the value.
 */

/** A closed set of strings, typed as the union (a union of literals built from an array widens to `string`). */
const Enum = <T extends string>(...values: T[]) => Type.Unsafe<T>(Type.Union(values.map((v) => Type.Literal(v))));

const Time = Type.Number({ minimum: 0 });
const Str = Type.String({ minLength: 1 });
const closed = { additionalProperties: false } as const;

const Account = Type.Object({ platformUserId: Str, login: Str, displayName: Type.Optional(Type.String()), kind: Enum('person', 'service', 'bot') }, closed);

const Comment = Type.Object({ platformId: Str, author: Account, body: Type.String(), createdAt: Time, editedAt: Type.Optional(Time), inReplyTo: Type.Optional(Str) }, closed);

const Thread = Type.Object(
  {
    platformId: Str,
    kind: Enum('review', 'issue'),
    path: Type.Optional(Str),
    line: Type.Optional(Type.Integer({ minimum: 0 })),
    side: Type.Optional(Enum('base', 'head')),
    revisionId: Type.Optional(Str),
    resolved: Type.Boolean(),
    resolvedBy: Type.Optional(Account),
    outdated: Type.Boolean(),
    comments: Type.Array(Comment),
  },
  closed,
);

const Reviewer = Type.Object(
  { reviewerRef: Str, kind: Enum('account', 'team', 'group'), login: Str, required: Type.Boolean(), requestedAt: Type.Optional(Time) },
  closed,
);

const Vote = Type.Object(
  {
    reviewerRef: Str,
    value: Enum('approved', 'changes-requested', 'commented', 'waiting', 'rejected', 'none'),
    platformValue: Str,
    votedAt: Time,
    revisionId: Type.Optional(Str),
    stale: Type.Boolean(),
  },
  closed,
);

const Check = Type.Object(
  {
    name: Str,
    state: Enum('pending', 'success', 'failure', 'neutral', 'skipped'),
    required: Type.Boolean(),
    revisionId: Str,
    url: Type.Optional(Str),
    startedAt: Type.Optional(Time),
    completedAt: Type.Optional(Time),
  },
  closed,
);

const Policy = Type.Object(
  {
    name: Str,
    kind: Enum('required-reviewers', 'min-reviewers', 'build', 'comments-resolved', 'work-item', 'other'),
    state: Enum('satisfied', 'pending', 'failing', 'not-applicable'),
    blocking: Type.Boolean(),
    requiredPaths: Type.Optional(Type.Array(Str)),
    approvalsRequired: Type.Optional(Type.Integer({ minimum: 1 })),
    authorCounts: Type.Optional(Type.Boolean()),
    codeOwnerReview: Type.Optional(Type.Boolean()),
    requiredReviewers: Type.Optional(Type.Array(Type.Object({ reviewerRef: Str, login: Str }, closed))),
  },
  closed,
);

const MergeRulesSchema = Type.Object(
  {
    state: Enum('read', 'partial', 'unreadable'),
    cause: Type.Optional(Enum('no-access', 'not-found', 'not-supported', 'failed')),
    staleApprovalsDismissed: Type.Optional(Type.Boolean()),
    upToDateRequired: Type.Optional(Type.Boolean()),
    threadResolutionRequired: Type.Optional(Type.Boolean()),
    checksComplete: Type.Optional(Type.Boolean()),
    behind: Type.Optional(Type.Boolean()),
  },
  closed,
);

const Iteration = Type.Object(
  { revisionId: Str, kind: Enum('head-sha', 'iteration'), sha: Str, pushedAt: Time, forcePush: Type.Boolean() },
  closed,
);

const ChangedPath = Type.Object(
  {
    path: Str,
    oldPath: Type.Optional(Str),
    status: Enum('added', 'modified', 'removed', 'renamed', 'copied'),
    additions: Type.Optional(Type.Integer({ minimum: 0 })),
    deletions: Type.Optional(Type.Integer({ minimum: 0 })),
    revisionId: Str,
  },
  closed,
);

const WorkItem = Type.Object(
  { ref: Str, title: Type.String(), state: Type.String(), type: Type.Optional(Type.String()), priority: Type.Optional(Type.Integer()), tags: Type.Array(Type.String()), url: Type.Optional(Str) },
  closed,
);

export const PullRequestDetailSchema = Type.Object(
  {
    prKey: Type.Unsafe<PullRequestDetail['prKey']>(Str),
    platformId: Str,
    repo: Str,
    number: Type.Integer({ minimum: 1 }),
    state: Enum('open', 'merged', 'closed'),
    draft: Type.Boolean(),
    title: Type.String(),
    body: Type.String(),
    author: Account,
    baseRef: Str,
    headRef: Str,
    headSha: Str,
    createdAt: Time,
    updatedAt: Time,
    closedAt: Type.Optional(Time),
    mergedAt: Type.Optional(Time),
    mergeable: Type.Optional(Enum('mergeable', 'conflicting', 'unknown')),
    labels: Type.Array(Type.String()),
    assignees: Type.Optional(Type.Array(Account)),
    reviewers: Type.Array(Reviewer),
    threads: Type.Array(Thread),
    votes: Type.Array(Vote),
    checks: Type.Array(Check),
    policies: Type.Array(Policy),
    revisions: Type.Array(Iteration),
    files: Type.Array(ChangedPath),
    workItems: Type.Array(WorkItem),
    commitTrailers: Type.Optional(Type.Array(Type.String({ maxLength: 200 }), { maxItems: 50 })),
    mergeRules: Type.Optional(MergeRulesSchema),
  },
  closed,
);

export const InvolvementHitSchema = Type.Object(
  {
    prKey: Type.Unsafe<InvolvementHit['prKey']>(Str),
    reasons: Type.Array(Enum('review-requested', 'team-review-requested', 'author', 'mentioned', 'code-owner', 'involved'), { minItems: 1 }),
    updatedAt: Time,
  },
  closed,
);

export const TeamSchema = Type.Object(
  { platformId: Str, name: Str, kind: Enum('team', 'group'), parent: Type.Optional(Str), memberLogins: Type.Optional(Type.Array(Str)) },
  closed,
);

export const OwnershipRuleSchema = Type.Object(
  { pattern: Str, owners: Type.Array(Str), source: Enum('codeowners', 'path-policy'), order: Type.Integer({ minimum: 0 }), required: Type.Boolean() },
  closed,
);

/** Thrown when a connector mapped something that is not the neutral model. The message names paths and rules, never values. */
export class ModelError extends Error {
  constructor(readonly what: string, readonly problems: readonly string[]) {
    super(`${what} is not the neutral model: ${problems.join('; ')}`);
    this.name = 'ModelError';
  }
}

function parse<S extends TSchema>(schema: S, what: string, value: unknown): Static<S> {
  if (Value.Check(schema, value)) return value;
  const problems = [...Value.Errors(schema, value)].slice(0, 8).map((e) => `${e.path === '' ? '/' : e.path} ${e.message.toLowerCase()}`);
  throw new ModelError(what, problems);
}

export const parsePullRequestDetail = (v: unknown): PullRequestDetail => parse(PullRequestDetailSchema, 'the pull request detail', v);
export const parseInvolvementHit = (v: unknown): InvolvementHit => parse(InvolvementHitSchema, 'the involvement hit', v);
export const parseTeam = (v: unknown): TeamDto => parse(TeamSchema, 'the team', v);
export const parseOwnershipRule = (v: unknown): OwnershipRule => parse(OwnershipRuleSchema, 'the ownership rule', v);
