/**
 * GitHub's own answer to what a PR needs before it can merge (F05 T004, #52): the decision on its reviews, the merge state, whether auto-merge is on,
 * and each check on the head commit with the platform's flag for "required for this PR". Readable by anyone who can read the repository, unlike the
 * branch protection REST reads. `isRequired` takes the PR's own number: given another number, or none, every check reads as not required, which
 * would look like a PR with nothing to wait for. A commit status needs the same argument.
 */
const CHECK_CONTEXTS = `{
                pageInfo { hasNextPage endCursor }
                nodes {
                  __typename
                  ... on CheckRun { name isRequired(pullRequestNumber: $number) }
                  ... on StatusContext { context isRequired(pullRequestNumber: $number) }
                }
              }`;

const MERGE_STATE_FIELDS = `      reviewDecision @include(if: $withState)
      mergeStateStatus @include(if: $withState)
      autoMergeRequest @include(if: $withState) { enabledAt }
      commits(last: 1) @include(if: $withState) {
        nodes { commit { oid statusCheckRollup { contexts(first: 100) ${CHECK_CONTEXTS} } } }
      }
`;

const detailQuery = (state: boolean): string => `query PrDetail($owner: String!, $name: String!, $number: Int!, $after: String${state ? ', $withState: Boolean!' : ''}) {
  rateLimit { cost limit remaining resetAt }
  repository(owner: $owner, name: $name) {
    pullRequest(number: $number) {
${state ? MERGE_STATE_FIELDS : ''}      reviewThreads(first: 50, after: $after) {
        totalCount
        pageInfo { hasNextPage endCursor }
        nodes {
          id isResolved isOutdated path line originalLine diffSide
          resolvedBy { __typename login id }
          comments(first: 100) {
            totalCount
            pageInfo { hasNextPage endCursor }
            nodes {
              id body createdAt lastEditedAt
              author { __typename login ... on User { id } ... on Bot { id } }
              replyTo { id }
              originalCommit { oid }
            }
          }
        }
      }
      closingIssuesReferences(first: 20) {
        nodes { number title state url repository { nameWithOwner } labels(first: 20) { nodes { name } } }
      }
      timelineItems(first: 100, itemTypes: [HEAD_REF_FORCE_PUSHED_EVENT]) {
        nodes { __typename ... on HeadRefForcePushedEvent { createdAt afterCommit { oid } } }
      }
    }
  }
}`;

/**
 * The PR's threads, closing issues and force pushes, and (F05 T004) GitHub's own merge state on the first page: one query per PR. A server that
 * does not know the merge state's fields (an older GitHub Enterprise Server) is asked again without them.
 */
export const PR_DETAIL_QUERY = detailQuery(true);

export const PR_DETAIL_QUERY_BASIC = detailQuery(false);

/** The checks of a PR's head commit past the first hundred, one page at a time (rare: a PR with over a hundred checks). */
export const PR_MERGE_STATE_QUERY = `query PrMergeState($owner: String!, $name: String!, $number: Int!, $checksAfter: String) {
  rateLimit { cost limit remaining resetAt }
  repository(owner: $owner, name: $name) {
    pullRequest(number: $number) {
      commits(last: 1) {
        nodes { commit { oid statusCheckRollup { contexts(first: 100, after: $checksAfter) ${CHECK_CONTEXTS} } } }
      }
    }
  }
}`;

/** The rest of one long thread: GitHub gives a thread's comments 100 at a time, and each page is a read that costs a point. */
export const THREAD_COMMENTS_QUERY = `query ThreadComments($id: ID!, $after: String) {
  rateLimit { cost limit remaining resetAt }
  node(id: $id) {
    ... on PullRequestReviewThread {
      comments(first: 100, after: $after) {
        totalCount
        pageInfo { hasNextPage endCursor }
        nodes {
          id body createdAt lastEditedAt
          author { __typename login ... on User { id } ... on Bot { id } }
          replyTo { id }
          originalCommit { oid }
        }
      }
    }
  }
}`;
