import { buildSchema, parse, validate, type GraphQLError, type GraphQLSchema } from 'graphql';

/**
 * The part of GitHub's GraphQL schema this app's queries use, and nothing else (#619). The mock validates every query it is sent
 * against it and answers an invalid one the way github.com does: 200, no `data`, an `errors` list. Without it the mock answered
 * whatever it was asked, and a query github.com rejects (#612: `... on Bot` inside `resolvedBy`, which is a `User`) passed every test.
 *
 * Written by hand from GitHub's public GraphQL reference (docs.github.com/en/graphql/reference), not copied from GitHub's schema
 * file: that file's licence has not been decided, so it is not vendored. It holds only the types, fields, arguments, nullability,
 * interface implementors and union members the connector asks for or the mock answers. A type, field or argument that is not here
 * is refused by the mock; add it here, from the reference, in the same change that makes a query use it.
 *
 * Read from the reference when this was written (verbatim signatures): Actor and its implementors, PageInfo, DiffSide, Commit.oid,
 * Issue.number, Issue.labels, PullRequest.closingIssuesReferences and .timelineItems, HeadRefForcePushedEvent, Repository.nameWithOwner.
 * Read from a summary of the reference (the page text was cut off before them): PullRequestReviewThread (including `resolvedBy: User`),
 * PullRequestReviewComment's fields, the connection types, Issue's other fields, Query.repository and Repository.pullRequest, and the
 * two resolve mutations.
 *
 * Read from the reference for #52 (F05, PullRequest.reviewDecision, .mergeStateStatus, .mergeable, .autoMergeRequest, and the argument names and
 * nullability of CheckRun.isRequired and StatusContext.isRequired): the field names and their descriptions only. Their enum values, the
 * `commits`, `statusCheckRollup` and `contexts` shapes, `CheckRun` and `StatusContext` fields and `AutoMergeRequest` are from memory of the
 * reference and are NOT CONFIRMED (the F05 research note says what a live check on github.com should compare).
 *
 * NOT CONFIRMED against the reference (the next live check on github.com should look at each):
 *   - `Query.rateLimit(dryRun: Boolean = false): RateLimit` (nullability and the argument) and every field of `RateLimit`;
 *   - `Query.node(id: ID!): Node` (nullability);
 *   - `PullRequestReviewThread.comments(skip:)`, `.path` and `.diffSide` nullability, and `.line` and `.originalLine` being nullable;
 *   - the full value list of `PullRequestTimelineItemsItemType` and the full member list of the union `PullRequestTimelineItems`:
 *     only the force-push value and member are here, so a query for any other timeline item is refused by the mock though github.com
 *     may accept it (a false refusal, never a false acceptance of a spread of the types here);
 *   - that `PullRequestReviewThread` implements `Node` and `PullRequest` implements `Node` (the spread `... on PullRequestReviewThread`
 *     under `node(id:)` needs it);
 *   - `ResolveReviewThreadInput.resolutionReason` (left out; no query sends it);
 *   - `PullRequest.isDraft`, and the mutations `markPullRequestReadyForReview` and `convertPullRequestToDraft` with their inputs and payloads
 *     (written from memory of the reference, for the draft setting's proof: check each against github.com before relying on them).
 */
const SDL = /* GraphQL */ `
schema {
  query: Query
  mutation: Mutation
}

scalar DateTime
scalar URI
scalar GitObjectID

interface Node {
  id: ID!
}

interface Actor {
  login: String!
  url: URI!
}

type User implements Node & Actor {
  id: ID!
  login: String!
  url: URI!
}

type Bot implements Node & Actor {
  id: ID!
  login: String!
  url: URI!
}

type Mannequin implements Node & Actor {
  id: ID!
  login: String!
  url: URI!
}

type Organization implements Node & Actor {
  id: ID!
  login: String!
  url: URI!
}

type EnterpriseUserAccount implements Node & Actor {
  id: ID!
  login: String!
  url: URI!
}

type Query {
  rateLimit(dryRun: Boolean = false): RateLimit
  repository(owner: String!, name: String!, followRenames: Boolean = true): Repository
  node(id: ID!): Node
}

type RateLimit {
  cost: Int!
  limit: Int!
  remaining: Int!
  resetAt: DateTime!
  used: Int!
  nodeCount: Int!
}

type Repository implements Node {
  id: ID!
  nameWithOwner: String!
  pullRequest(number: Int!): PullRequest
}

type PageInfo {
  hasNextPage: Boolean!
  hasPreviousPage: Boolean!
  startCursor: String
  endCursor: String
}

enum DiffSide {
  LEFT
  RIGHT
}

type Commit implements Node {
  id: ID!
  oid: GitObjectID!
  statusCheckRollup: StatusCheckRollup
}

type PullRequest implements Node {
  id: ID!
  number: Int!
  isDraft: Boolean!
  headRefOid: GitObjectID!
  reviewDecision: PullRequestReviewDecision
  mergeStateStatus: MergeStateStatus!
  mergeable: MergeableState!
  autoMergeRequest: AutoMergeRequest
  commits(after: String, before: String, first: Int, last: Int): PullRequestCommitConnection!
  reviewThreads(after: String, before: String, first: Int, last: Int): PullRequestReviewThreadConnection!
  closingIssuesReferences(
    after: String
    before: String
    excludeUserLinked: Boolean = false
    first: Int
    last: Int
    userLinkedOnly: Boolean = false
  ): IssueConnection
  timelineItems(
    after: String
    before: String
    first: Int
    itemTypes: [PullRequestTimelineItemsItemType!]
    last: Int
    since: DateTime
    skip: Int
  ): PullRequestTimelineItemsConnection!
}

type PullRequestReviewThreadConnection {
  nodes: [PullRequestReviewThread]
  pageInfo: PageInfo!
  totalCount: Int!
}

type PullRequestReviewThread implements Node {
  id: ID!
  isResolved: Boolean!
  isOutdated: Boolean!
  path: String!
  line: Int
  originalLine: Int
  diffSide: DiffSide!
  resolvedBy: User
  comments(after: String, before: String, first: Int, last: Int, skip: Int): PullRequestReviewCommentConnection!
}

type PullRequestReviewCommentConnection {
  nodes: [PullRequestReviewComment]
  pageInfo: PageInfo!
  totalCount: Int!
}

type PullRequestReviewComment implements Node {
  id: ID!
  databaseId: Int
  body: String!
  createdAt: DateTime!
  lastEditedAt: DateTime
  author: Actor
  replyTo: PullRequestReviewComment
  originalCommit: Commit
  path: String!
  line: Int
}

enum PullRequestReviewDecision {
  APPROVED
  CHANGES_REQUESTED
  REVIEW_REQUIRED
}

enum MergeStateStatus {
  BEHIND
  BLOCKED
  CLEAN
  DIRTY
  DRAFT
  HAS_HOOKS
  UNKNOWN
  UNSTABLE
}

enum MergeableState {
  CONFLICTING
  MERGEABLE
  UNKNOWN
}

enum PullRequestMergeMethod {
  MERGE
  REBASE
  SQUASH
}

type AutoMergeRequest {
  enabledAt: DateTime
  mergeMethod: PullRequestMergeMethod!
}

type PullRequestCommitConnection {
  nodes: [PullRequestCommit]
  pageInfo: PageInfo!
  totalCount: Int!
}

type PullRequestCommit implements Node {
  id: ID!
  commit: Commit!
}

enum StatusState {
  ERROR
  EXPECTED
  FAILURE
  PENDING
  SUCCESS
}

type StatusCheckRollup implements Node {
  id: ID!
  state: StatusState!
  contexts(after: String, before: String, first: Int, last: Int): StatusCheckRollupContextConnection!
}

union StatusCheckRollupContext = CheckRun | StatusContext

type StatusCheckRollupContextConnection {
  nodes: [StatusCheckRollupContext]
  pageInfo: PageInfo!
  totalCount: Int!
}

enum CheckStatusState {
  COMPLETED
  IN_PROGRESS
  PENDING
  QUEUED
  REQUESTED
  WAITING
}

enum CheckConclusionState {
  ACTION_REQUIRED
  CANCELLED
  FAILURE
  NEUTRAL
  SKIPPED
  STALE
  STARTUP_FAILURE
  SUCCESS
  TIMED_OUT
}

type CheckRun implements Node {
  id: ID!
  name: String!
  status: CheckStatusState!
  conclusion: CheckConclusionState
  isRequired(pullRequestId: ID, pullRequestNumber: Int): Boolean!
}

type StatusContext implements Node {
  id: ID!
  context: String!
  state: StatusState!
  isRequired(pullRequestId: ID, pullRequestNumber: Int): Boolean!
}

enum IssueState {
  OPEN
  CLOSED
}

type IssueConnection {
  nodes: [Issue]
  pageInfo: PageInfo!
  totalCount: Int!
}

type Issue implements Node {
  id: ID!
  number: Int!
  title: String!
  state: IssueState!
  url: URI!
  repository: Repository!
  labels(after: String, before: String, first: Int, last: Int): LabelConnection
}

type LabelConnection {
  nodes: [Label]
  pageInfo: PageInfo!
  totalCount: Int!
}

type Label implements Node {
  id: ID!
  name: String!
}

enum PullRequestTimelineItemsItemType {
  HEAD_REF_FORCE_PUSHED_EVENT
}

union PullRequestTimelineItems = HeadRefForcePushedEvent

type PullRequestTimelineItemsConnection {
  nodes: [PullRequestTimelineItems]
  pageInfo: PageInfo!
  totalCount: Int!
}

type HeadRefForcePushedEvent implements Node {
  id: ID!
  createdAt: DateTime!
  actor: Actor
  afterCommit: Commit
  beforeCommit: Commit
}

type Mutation {
  resolveReviewThread(input: ResolveReviewThreadInput!): ResolveReviewThreadPayload
  unresolveReviewThread(input: UnresolveReviewThreadInput!): UnresolveReviewThreadPayload
  markPullRequestReadyForReview(input: MarkPullRequestReadyForReviewInput!): MarkPullRequestReadyForReviewPayload
  convertPullRequestToDraft(input: ConvertPullRequestToDraftInput!): ConvertPullRequestToDraftPayload
}

input MarkPullRequestReadyForReviewInput {
  pullRequestId: ID!
  clientMutationId: String
}

input ConvertPullRequestToDraftInput {
  pullRequestId: ID!
  clientMutationId: String
}

type MarkPullRequestReadyForReviewPayload {
  clientMutationId: String
  pullRequest: PullRequest
}

type ConvertPullRequestToDraftPayload {
  clientMutationId: String
  pullRequest: PullRequest
}

input ResolveReviewThreadInput {
  threadId: ID!
  clientMutationId: String
}

input UnresolveReviewThreadInput {
  threadId: ID!
  clientMutationId: String
}

type ResolveReviewThreadPayload {
  clientMutationId: String
  thread: PullRequestReviewThread
}

type UnresolveReviewThreadPayload {
  clientMutationId: String
  thread: PullRequestReviewThread
}
`;

let schema: GraphQLSchema | undefined;
/** The schema, built once. A mistake in the file above throws here, on first use, naming it. */
export const githubSchema = (): GraphQLSchema => (schema ??= buildSchema(SDL));

/** What github.com answers an invalid query with: `errors` only, each with its message and where in the query it is. */
export interface GraphqlProblem {
  message: string;
  locations?: readonly { line: number; column: number }[];
  extensions: { code: string };
}

/** The problems with a query, as github.com would give them: a syntax error or a validation error. Empty when the query is valid. */
export function checkQuery(query: string): GraphqlProblem[] {
  let document;
  try {
    document = parse(query);
  } catch (e) {
    const g = e as GraphQLError;
    return [{ message: g.message, ...(g.locations === undefined ? {} : { locations: g.locations }), extensions: { code: 'parse_error' } }];
  }
  return validate(githubSchema(), document).map((g) => ({
    message: g.message,
    ...(g.locations === undefined ? {} : { locations: g.locations }),
    extensions: { code: 'validation_error' },
  }));
}
