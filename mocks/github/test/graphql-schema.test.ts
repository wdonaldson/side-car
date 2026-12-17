/* eslint-disable @typescript-eslint/no-explicit-any */
import { describe, expect, it } from 'vitest';
import { checkQuery, githubSchema } from '../src/index.js';
import { AUTH } from './helpers.js';
import { start } from './helpers.js';

// #619: the mock validates every GraphQL query against the part of GitHub's schema the app uses, and answers an invalid one as
// github.com does: 200, `errors`, no `data`. The old form of #612 is the negative case that github.com refused and the mock did not.

const messages = (q: string): string[] => checkQuery(q).map((p) => p.message);

/** What PR detail asked for before #612 was fixed: `resolvedBy` is a `User`, so a `Bot` fragment cannot be spread inside it. */
const DETAIL_BEFORE_612 = `query PrDetail($owner: String!, $name: String!, $number: Int!, $after: String) {
  rateLimit { cost limit remaining resetAt }
  repository(owner: $owner, name: $name) {
    pullRequest(number: $number) {
      reviewThreads(first: 50, after: $after) {
        totalCount
        pageInfo { hasNextPage endCursor }
        nodes {
          id isResolved isOutdated path line originalLine diffSide
          resolvedBy { __typename login ... on User { id } ... on Bot { id } }
          comments(first: 100) {
            totalCount
            nodes { id body createdAt lastEditedAt author { __typename login ... on User { id } ... on Bot { id } } replyTo { id } originalCommit { oid } }
          }
        }
      }
    }
  }
}`;

describe('the schema', () => {
  it('builds, and says what a query that github.com accepts looks like', () => {
    expect(githubSchema().getType('PullRequestReviewThread')).toBeDefined();
    expect(messages('query Q($owner: String!, $name: String!, $number: Int!) { repository(owner: $owner, name: $name) { pullRequest(number: $number) { reviewThreads(first: 5) { nodes { id resolvedBy { __typename login id } } } } } }')).toEqual([]);
  });

  it('refuses the old form of #612: a Bot fragment spread inside resolvedBy, which is a User', () => {
    const found = messages(DETAIL_BEFORE_612);
    expect(found).toHaveLength(1);
    expect(found[0]).toMatch(/Fragment cannot be spread here as objects of type "User" can never be of type "Bot"/);
    expect(checkQuery(DETAIL_BEFORE_612)[0]?.locations?.[0]?.line).toBe(10);
  });

  it('accepts the same fragments where the type is an Actor: the author of a comment', () => {
    expect(messages('{ node(id: "x") { ... on PullRequestReviewThread { comments(first: 1) { nodes { author { __typename login ... on User { id } ... on Bot { id } } } } } } }')).toEqual([]);
  });

  it('refuses a field, an argument, a type and a variable that github.com would refuse', () => {
    expect(messages('{ rateLimit { cost nope } }')[0]).toContain('Cannot query field "nope" on type "RateLimit"');
    expect(messages('{ repository(owner: "a", name: "b", nope: 1) { id } }')[0]).toContain('Unknown argument "nope"');
    expect(messages('{ repository(owner: "a") { id } }')[0]).toContain('argument "name" of type "String!" is required');
    expect(messages('{ node(id: "x") { ... on NoSuchType { id } } }')[0]).toContain('Unknown type "NoSuchType"');
    expect(messages('query Q($n: String!) { repository(owner: "a", name: "b") { pullRequest(number: $n) { id } } }')[0]).toContain('Variable "$n" of type "String!" used in position expecting type "Int!"');
    expect(messages('query Q($n: Int!) { rateLimit { cost } }')[0]).toContain('Variable "$n" is never used');
    expect(messages('{ repository(owner: "a", name: "b") { pullRequest(number: 1) { timelineItems(first: 1, itemTypes: [NOT_A_TYPE]) { nodes { __typename } } } } }')[0]).toContain('Value "NOT_A_TYPE" does not exist in "PullRequestTimelineItemsItemType" enum');
  });

  it('refuses a selection on a scalar, a missing selection on an object, and a syntax error', () => {
    expect(messages('{ rateLimit { cost { x } } }')[0]).toContain('must not have a selection');
    expect(messages('{ rateLimit }')[0]).toContain('must have a selection of subfields');
    const bad = checkQuery('{ rateLimit { cost }');
    expect(bad[0]?.extensions.code).toBe('parse_error');
  });

  it('gives each problem as github.com does: a message, where it is and a code, and nothing else', () => {
    const [first] = checkQuery('{ rateLimit { nope } }');
    expect(Object.keys(first ?? {}).sort()).toEqual(['extensions', 'locations', 'message']);
    expect(first?.extensions.code).toBe('validation_error');
  });
});

describe('the mock, over HTTP', () => {
  const post = async (mock: any, path: string, query: string, variables: object = {}) => mock.app.inject({ method: 'POST', url: path, headers: AUTH, payload: { query, variables } });
  const vars = { owner: 'contoso', name: 'web-app', number: 101, after: null };

  it('answers the old form of #612 as github.com did: 200, errors, no data', async () => {
    const { mock } = await start();
    const res = await post(mock, '/graphql', DETAIL_BEFORE_612, vars);
    expect(res.statusCode).toBe(200);
    const body = res.json();
    expect(body.data).toBeUndefined();
    expect(body.errors[0].message).toMatch(/can never be of type "Bot"/);
    const logged = mock.requestLog.list().find((r: any) => r.graphql !== undefined);
    expect(logged).toMatchObject({ path: '/graphql', status: 200 });
  });

  it('refuses an invalid query on the Enterprise Server path as well, and before it asks whether it answers that operation', async () => {
    const { mock } = await start();
    const res = await post(mock, '/api/graphql', 'query Unimplemented { viewer { login } }');
    expect(res.statusCode).toBe(200);
    expect(res.json().errors[0].message).toContain('Cannot query field "viewer"');
  });

  it('answers a valid query as before', async () => {
    const { mock } = await start();
    const valid = DETAIL_BEFORE_612.replace('resolvedBy { __typename login ... on User { id } ... on Bot { id } }', 'resolvedBy { __typename login id }');
    const res = await post(mock, '/graphql', valid, vars);
    expect(res.statusCode).toBe(200);
    expect(res.json().errors).toBeUndefined();
    expect(res.json().data.repository.pullRequest.reviewThreads.nodes.length).toBeGreaterThan(0);
  });
});
