/* eslint-disable @typescript-eslint/no-explicit-any */
import { checkQuery, createMockGithub, type MockGithub } from '@prdash/mock-github';
import { loadScenario } from '@prdash/mock-shared';
import { afterEach, describe, expect, it } from 'vitest';
import { PR_DETAIL_QUERY, PR_DETAIL_QUERY_BASIC, PR_MERGE_STATE_QUERY, THREAD_COMMENTS_QUERY } from '../adapters/github/pull-request.js';

// #619: every GraphQL query the GitHub connector builds is valid against the schema the mock holds (the part of GitHub's that we
// use, written from its reference), so a query github.com would refuse fails here and not in the first live check (#612). A query
// added to the connector goes in the list below.

const QUERIES = { PR_DETAIL_QUERY, PR_DETAIL_QUERY_BASIC, PR_MERGE_STATE_QUERY, THREAD_COMMENTS_QUERY } as const;

const open: MockGithub[] = [];
afterEach(async () => {
  while (open.length > 0) await open.pop()?.close();
});

describe('the queries the GitHub connector builds', () => {
  it.each(Object.entries(QUERIES))('%s is valid', (_name, query) => {
    expect(checkQuery(query)).toEqual([]);
  });

  it.each(Object.entries(QUERIES))('%s is answered by the mock without errors, at both endpoints', async (name, query) => {
    const mock = await createMockGithub({ scenario: JSON.parse(JSON.stringify(loadScenario('default'))), logDestination: { write: () => undefined } });
    open.push(mock);
    const variables = name === 'PR_DETAIL_QUERY' ? { owner: 'contoso', name: 'web-app', number: 101, after: null, withState: true } : name === 'PR_DETAIL_QUERY_BASIC' ? { owner: 'contoso', name: 'web-app', number: 101, after: null } : name === 'PR_MERGE_STATE_QUERY' ? { owner: 'contoso', name: 'web-app', number: 101, checksAfter: null } : { id: 'PRRT_1', after: null };
    for (const url of ['/graphql', '/api/graphql']) {
      const res = await mock.app.inject({ method: 'POST', url, headers: { authorization: 'Bearer mock-token-priya' }, payload: { query, variables } });
      expect(res.statusCode).toBe(200);
      const errors = (res.json() as any).errors as { message: string }[] | undefined;
      // The thread comments query names a thread that may not exist: its only allowed error is the not-found one, never a validation one.
      expect((errors ?? []).filter((e) => !/Could not resolve to a node/.test(e.message))).toEqual([]);
    }
  });

  it('would catch the form of #612: a Bot fragment inside resolvedBy', () => {
    const before = PR_DETAIL_QUERY.replace('resolvedBy { __typename login id }', 'resolvedBy { __typename login ... on User { id } ... on Bot { id } }');
    expect(before).not.toBe(PR_DETAIL_QUERY);
    expect(checkQuery(before)[0]?.message).toMatch(/can never be of type "Bot"/);
  });
});
