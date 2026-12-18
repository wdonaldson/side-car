import { Type, type Static, type TSchema } from '@sinclair/typebox';
import { Value } from '@sinclair/typebox/value';
import { ConnectorFailure } from '../../domain/errors.js';

/**
 * What the Azure DevOps REST API sends that the connector reads, as schemas: a response is validated before any of it is
 * mapped, so a sign-in page, a proxy or a server version that changed a field fails here with the path of the field, never
 * with a value. Objects are open (the service adds fields); only what is read is named.
 */
const Str = Type.String({ minLength: 1 });
const list = <T extends TSchema>(item: T) => Type.Object({ value: Type.Array(item), count: Type.Optional(Type.Integer()) });

export const ProjectList = list(Type.Object({ id: Str, name: Str, state: Type.Optional(Type.String()) }));
export const RepoList = list(Type.Object({ id: Str, name: Str, isDisabled: Type.Optional(Type.Boolean()), project: Type.Optional(Type.Object({ id: Str })) }));
export const TeamList = list(Type.Object({ id: Str, name: Str }));
export const MemberList = list(
  Type.Object({
    identity: Type.Object({ id: Type.Optional(Type.String()), uniqueName: Str, displayName: Type.Optional(Type.String()), isContainer: Type.Optional(Type.Boolean()) }),
  }),
);
export const ConnectionData = Type.Object({
  authenticatedUser: Type.Object({
    id: Str,
    providerDisplayName: Type.Optional(Type.String()),
    customDisplayName: Type.Optional(Type.String()),
    properties: Type.Optional(
      Type.Object({
        Account: Type.Optional(Type.Object({ $value: Type.Optional(Type.String()) })),
        SchemaClassName: Type.Optional(Type.Object({ $value: Type.Optional(Type.String()) })),
      }),
    ),
  }),
});

// ---- pull requests ----------------------------------------------------------------------------------

const Opt = <T extends TSchema>(t: T) => Type.Optional(t);
const Account = Type.Object({
  id: Str,
  displayName: Opt(Type.String()),
  uniqueName: Opt(Type.String()),
  descriptor: Opt(Type.String()),
  isContainer: Opt(Type.Boolean()),
});
const Reviewer = Type.Object({
  id: Str,
  displayName: Opt(Type.String()),
  uniqueName: Opt(Type.String()),
  vote: Type.Integer(),
  isRequired: Opt(Type.Boolean()),
  hasDeclined: Opt(Type.Boolean()),
  isContainer: Opt(Type.Boolean()),
});
const Repository = Type.Object({ id: Str, name: Str, project: Type.Object({ id: Str, name: Str }) });
const Commit = Type.Object({ commitId: Str });

/** A PR as the single read and the list both give it. */
export const PrSummary = Type.Object({
  pullRequestId: Type.Integer({ minimum: 1 }),
  status: Type.String(),
  createdBy: Account,
  creationDate: Str,
  closedDate: Opt(Type.String()),
  title: Type.String(),
  description: Opt(Type.Union([Type.String(), Type.Null()])),
  sourceRefName: Str,
  targetRefName: Str,
  mergeStatus: Opt(Type.String()),
  isDraft: Opt(Type.Boolean()),
  lastMergeSourceCommit: Opt(Commit),
  reviewers: Opt(Type.Array(Reviewer)),
  labels: Opt(Type.Array(Type.Object({ name: Str, active: Opt(Type.Boolean()) }))),
  artifactId: Opt(Type.String()),
  repository: Repository,
});
export const PrList = list(PrSummary);

export const IterationList = list(
  Type.Object({ id: Type.Integer({ minimum: 1 }), createdDate: Str, updatedDate: Opt(Type.String()), reason: Opt(Type.String()), sourceRefCommit: Opt(Commit) }),
);
/** The commits of a PR: the message (cut by the list when long, which it says) and nothing else. */
export const CommitList = Type.Object({
  value: Type.Array(Type.Object({ commitId: Str, comment: Opt(Type.String()), commentTruncated: Opt(Type.Boolean()) })),
});
export const ChangeList = Type.Object({
  changeEntries: Type.Array(Type.Object({ item: Opt(Type.Object({ path: Opt(Type.String()) })), changeType: Type.Union([Type.String(), Type.Integer()]), originalPath: Opt(Type.String()) })),
  nextSkip: Opt(Type.Integer()),
  nextTop: Opt(Type.Integer()),
});

const Line = Type.Union([Type.Null(), Type.Object({ line: Type.Integer() })]);
export const ThreadList = list(
  Type.Object({
    id: Type.Integer(),
    status: Opt(Type.Union([Type.String(), Type.Integer()])),
    publishedDate: Opt(Type.String()),
    lastUpdatedDate: Opt(Type.String()),
    isDeleted: Opt(Type.Boolean()),
    threadContext: Opt(Type.Union([Type.Null(), Type.Object({ filePath: Opt(Type.String()), rightFileStart: Opt(Line), leftFileStart: Opt(Line) })])),
    pullRequestThreadContext: Opt(Type.Union([Type.Null(), Type.Object({ iterationContext: Opt(Type.Object({ secondComparingIteration: Opt(Type.Integer()) })) })])),
    properties: Opt(Type.Union([Type.Null(), Type.Record(Type.String(), Type.Object({ $value: Opt(Type.Unknown()) }))])),
    comments: Opt(
      Type.Array(
        Type.Object({
          id: Type.Integer(),
          parentCommentId: Opt(Type.Integer()),
          author: Opt(Account),
          content: Opt(Type.Union([Type.String(), Type.Null()])),
          publishedDate: Opt(Type.String()),
          lastContentUpdatedDate: Opt(Type.String()),
          commentType: Opt(Type.Union([Type.String(), Type.Integer()])),
          isDeleted: Opt(Type.Boolean()),
        }),
      ),
    ),
  }),
);

/** Statuses outside services posted to a PR (`pullRequests/{id}/statuses`). */
export const StatusList = list(
  Type.Object({
    state: Type.String(),
    context: Type.Object({ name: Type.String(), genre: Opt(Type.Union([Type.String(), Type.Null()])) }),
    creationDate: Opt(Type.String()),
    updatedDate: Opt(Type.String()),
  }),
);

/** The Graph API: a descriptor, a project's security groups, and who is directly in one. */
export const GraphDescriptor = Type.Object({ value: Str });
export const GraphGroupList = list(Type.Object({ descriptor: Str, displayName: Str, principalName: Opt(Type.String()), originId: Opt(Type.String()) }));
export const GraphMembershipList = list(Type.Object({ memberDescriptor: Str }));

export const EvaluationList = list(
  Type.Object({
    status: Type.String(),
    startedDate: Opt(Type.String()),
    completedDate: Opt(Type.Union([Type.String(), Type.Null()])),
    configuration: Type.Object({
      isBlocking: Opt(Type.Boolean()),
      isEnabled: Opt(Type.Boolean()),
      type: Type.Object({ id: Str, displayName: Opt(Type.String()) }),
      settings: Opt(Type.Record(Type.String(), Type.Unknown())),
    }),
    context: Opt(Type.Union([Type.Null(), Type.Object({ buildId: Opt(Type.Integer()) })])),
  }),
);
export const WorkItemRefs = list(Type.Object({ id: Type.Union([Type.String({ pattern: '^\\d+$' }), Type.Integer()]) }));
export const WorkItemBatch = list(Type.Union([Type.Null(), Type.Object({ id: Type.Integer(), fields: Type.Record(Type.String(), Type.Unknown()) })]));

export const RepoSummary = Type.Object({ id: Str, name: Str, defaultBranch: Type.Optional(Type.String()) });
export const PolicyList = list(
  Type.Object({
    id: Type.Integer(),
    isEnabled: Type.Optional(Type.Boolean()),
    isBlocking: Type.Optional(Type.Boolean()),
    isDeleted: Type.Optional(Type.Boolean()),
    type: Type.Object({ id: Str }),
    settings: Type.Object({ requiredReviewerIds: Type.Optional(Type.Array(Str)), filenamePatterns: Type.Optional(Type.Array(Type.String())) }),
  }),
);
/** The identities a descriptor lookup answers: an entry the service does not know is `null`, not an error. */
export const IdentityList = list(
  Type.Union([
    Type.Null(),
    Type.Object({
      id: Str,
      providerDisplayName: Type.Optional(Type.String()),
      isContainer: Type.Optional(Type.Boolean()),
      properties: Type.Optional(Type.Object({ Account: Type.Optional(Type.Object({ $value: Type.Optional(Type.String()) })) })),
    }),
  ]),
);

/** Returns `value` as its schema's type, or throws `unsupported` naming the paths that do not fit (never the values). */
export function parseResponse<S extends TSchema>(schema: S, what: string, value: unknown): Static<S> {
  if (Value.Check(schema, value)) return value;
  const problems = [...Value.Errors(schema, value)].slice(0, 5).map((e) => `${e.path === '' ? '/' : e.path} ${e.message.toLowerCase()}`);
  throw new ConnectorFailure('unsupported', `Azure DevOps answered ${what} in a form this app does not understand (${problems.join('; ')}). The server may be a version it does not support.`);
}
