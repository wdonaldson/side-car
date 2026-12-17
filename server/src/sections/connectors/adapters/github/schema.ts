import { Type, type Static, type TSchema } from '@sinclair/typebox';
import { Value } from '@sinclair/typebox/value';
import { ConnectorFailure } from '../../domain/errors.js';

/**
 * What the GitHub REST API sends that the connector reads, as schemas: a response is validated before any of it is mapped,
 * so a proxy's HTML page or a server version that changed a field fails here with the path of the field, never with a
 * value. Objects are open (GitHub adds fields); only what is read is named.
 */
const Str = Type.String({ minLength: 1 });

export const UserResponse = Type.Object({
  login: Str,
  node_id: Str,
  type: Type.String(),
  name: Type.Optional(Type.Union([Type.String(), Type.Null()])),
  email: Type.Optional(Type.Union([Type.String(), Type.Null()])),
});
export const OrgResponse = Type.Object({ login: Str, node_id: Str });
export const OrgList = Type.Array(OrgResponse);
export const RepoResponse = Type.Object({ name: Str, node_id: Str, owner: Type.Object({ login: Str, node_id: Str }) });
export const RepoList = Type.Array(RepoResponse);
export const TeamResponse = Type.Object({
  slug: Str,
  node_id: Str,
  parent: Type.Optional(Type.Union([Type.Object({ node_id: Str }), Type.Null()])),
});
export const TeamList = Type.Array(TeamResponse);
export const MemberList = Type.Array(Type.Object({ login: Str }));
export const EmailList = Type.Array(Type.Object({ email: Str, primary: Type.Boolean(), verified: Type.Boolean() }));

/** Returns `value` as its schema's type, or throws `unsupported` naming the paths that do not fit (never the values). */
export function parseResponse<S extends TSchema>(schema: S, what: string, value: unknown): Static<S> {
  if (Value.Check(schema, value)) return value;
  const problems = [...Value.Errors(schema, value)].slice(0, 5).map((e) => `${e.path === '' ? '/' : e.path} ${e.message.toLowerCase()}`);
  throw new ConnectorFailure('unsupported', `GitHub answered ${what} in a form this app does not understand (${problems.join('; ')}). The server may be a version it does not support.`);
}

// ---- pull request reads (F01 T010) ----------------------------------------------------------------------------------

const Nullable = <T extends TSchema>(t: T) => Type.Union([t, Type.Null()]);
const Time = Str;
const Actor = Type.Object({ login: Str, node_id: Str, type: Type.String() });
const NullableActor = Nullable(Actor);

export const PullResponse = Type.Object({
  node_id: Str,
  number: Type.Integer(),
  state: Type.String(),
  title: Type.String(),
  body: Type.Optional(Nullable(Type.String())),
  draft: Type.Optional(Type.Boolean()),
  user: NullableActor,
  created_at: Time,
  updated_at: Time,
  closed_at: Nullable(Type.String()),
  merged_at: Type.Optional(Nullable(Type.String())),
  merged: Type.Optional(Type.Boolean()),
  mergeable: Type.Optional(Nullable(Type.Boolean())),
  labels: Type.Array(Type.Object({ name: Type.String() })),
  requested_reviewers: Type.Optional(Type.Array(Actor)),
  /** Absent when the platform does not say; an empty list when it says there are none. */
  assignees: Type.Optional(Type.Array(Actor)),
  requested_teams: Type.Optional(Type.Array(Type.Object({ slug: Str, node_id: Str }))),
  head: Type.Object({ ref: Str, sha: Str }),
  base: Type.Object({ ref: Str }),
});

/** The commits of a PR: only the message is read; everything else of a commit is left where it is. */
export const CommitList = Type.Array(Type.Object({ sha: Type.String(), commit: Type.Object({ message: Type.String() }) }));

export const ReviewList = Type.Array(
  Type.Object({ user: NullableActor, state: Type.String(), submitted_at: Type.Optional(Nullable(Type.String())), commit_id: Type.Optional(Nullable(Type.String())) }),
);
export const FileList = Type.Array(
  Type.Object({ filename: Str, status: Type.String(), additions: Type.Integer(), deletions: Type.Integer(), previous_filename: Type.Optional(Type.String()) }),
);
export const IssueCommentList = Type.Array(
  Type.Object({ node_id: Str, user: NullableActor, body: Type.String(), created_at: Time, updated_at: Time }),
);
export const CheckRunsPage = Type.Object({
  check_runs: Type.Array(
    Type.Object({
      name: Str,
      status: Type.String(),
      conclusion: Nullable(Type.String()),
      html_url: Type.Optional(Nullable(Type.String())),
      details_url: Type.Optional(Nullable(Type.String())),
      started_at: Type.Optional(Nullable(Type.String())),
      completed_at: Type.Optional(Nullable(Type.String())),
    }),
  ),
});
export const StatusPage = Type.Object({
  statuses: Type.Array(Type.Object({ context: Str, state: Type.String(), target_url: Type.Optional(Nullable(Type.String())), created_at: Time })),
});
export const ProtectionResponse = Type.Object({
  required_status_checks: Type.Optional(
    Type.Object({ strict: Type.Optional(Type.Boolean()), contexts: Type.Optional(Type.Array(Type.String())), checks: Type.Optional(Type.Array(Type.Object({ context: Str }))) }),
  ),
  required_pull_request_reviews: Type.Optional(Type.Object({ required_approving_review_count: Type.Optional(Type.Integer()), require_code_owner_reviews: Type.Optional(Type.Boolean()), dismiss_stale_reviews: Type.Optional(Type.Boolean()) })),
  required_conversation_resolution: Type.Optional(Type.Object({ enabled: Type.Boolean() })),
});
export const RuleList = Type.Array(Type.Object({ type: Type.String(), parameters: Type.Optional(Type.Record(Type.String(), Type.Unknown())) }));

export const SearchPage = Type.Object({
  total_count: Type.Integer(),
  incomplete_results: Type.Optional(Type.Boolean()),
  items: Type.Array(Type.Object({ number: Type.Integer(), updated_at: Time, repository_url: Str, pull_request: Type.Optional(Type.Object({}, { additionalProperties: true })) })),
});
export const MyTeamList = Type.Array(Type.Object({ slug: Str, organization: Type.Object({ login: Str }) }));

const PageInfo = Type.Object({ hasNextPage: Type.Boolean(), endCursor: Nullable(Type.String()) });
const GqlActor = Nullable(Type.Object({ __typename: Type.String(), login: Str, id: Type.Optional(Type.String()) }));
const GqlComment = Type.Object({
  id: Str,
  author: GqlActor,
  body: Type.String(),
  createdAt: Time,
  lastEditedAt: Type.Optional(Nullable(Type.String())),
  replyTo: Type.Optional(Nullable(Type.Object({ id: Str }))),
  originalCommit: Type.Optional(Nullable(Type.Object({ oid: Str }))),
});
export const GqlThread = Type.Object({
  id: Str,
  isResolved: Type.Boolean(),
  isOutdated: Type.Boolean(),
  path: Nullable(Type.String()),
  line: Type.Optional(Nullable(Type.Integer())),
  originalLine: Type.Optional(Nullable(Type.Integer())),
  diffSide: Type.Optional(Nullable(Type.String())),
  resolvedBy: Type.Optional(GqlActor),
  comments: Type.Object({ totalCount: Type.Integer(), pageInfo: Type.Optional(PageInfo), nodes: Type.Array(GqlComment) }),
});
/** `node(id:)` on a review thread: the next page of its comments. */
export const GqlThreadComments = Type.Object({
  node: Nullable(Type.Object({ comments: Type.Object({ totalCount: Type.Integer(), pageInfo: PageInfo, nodes: Type.Array(GqlComment) }) })),
});
const GqlRollupCommits = Type.Object({
  nodes: Type.Array(
    Type.Object({
      commit: Type.Object({
        oid: Str,
        statusCheckRollup: Nullable(
          Type.Object({
            contexts: Type.Object({
              pageInfo: Type.Object({ hasNextPage: Type.Boolean(), endCursor: Nullable(Type.String()) }),
              nodes: Type.Array(Type.Object({ __typename: Type.String(), name: Type.Optional(Type.String()), context: Type.Optional(Type.String()), isRequired: Type.Boolean() })),
            }),
          }),
        ),
      }),
    }),
  ),
});

export const GqlPrDetail = Type.Object({
  repository: Nullable(
    Type.Object({
      pullRequest: Nullable(
        Type.Object({
          reviewThreads: Type.Object({
            totalCount: Type.Integer(),
            pageInfo: Type.Object({ hasNextPage: Type.Boolean(), endCursor: Nullable(Type.String()) }),
            nodes: Type.Array(GqlThread),
          }),
          closingIssuesReferences: Type.Object({
            nodes: Type.Array(
              Type.Object({
                number: Type.Integer(),
                title: Type.String(),
                state: Type.String(),
                url: Type.Optional(Type.String()),
                repository: Type.Object({ nameWithOwner: Str }),
                labels: Type.Optional(Nullable(Type.Object({ nodes: Type.Array(Type.Object({ name: Type.String() })) }))),
              }),
            ),
          }),
          timelineItems: Type.Object({
            nodes: Type.Array(Type.Object({ __typename: Type.String(), createdAt: Type.Optional(Type.String()), afterCommit: Type.Optional(Nullable(Type.Object({ oid: Str }))) })),
          }),
          /** The merge state (F05 T004), on the first page only. */
          reviewDecision: Type.Optional(Nullable(Type.String())),
          mergeStateStatus: Type.Optional(Type.String()),
          autoMergeRequest: Type.Optional(Nullable(Type.Object({}))),
          commits: Type.Optional(GqlRollupCommits),
        }),
      ),
    }),
  ),
});

export const RepoInfo = Type.Object({ default_branch: Str });

/** The further pages of a head commit's checks (F05 T004). */
export const GqlMergeState = Type.Object({ repository: Nullable(Type.Object({ pullRequest: Nullable(Type.Object({ commits: GqlRollupCommits })) })) });
