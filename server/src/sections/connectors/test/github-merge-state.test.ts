/* eslint-disable @typescript-eslint/no-explicit-any */
import type { PrKey, SourceRef, TokenSource } from '@prdash/contracts';
import { Secret, createLoggerFactory, memoryDestination } from '@prdash/core';
import { createMockGithub, type MockGithub } from '@prdash/mock-github';
import { loadScenario } from '@prdash/mock-shared';
import { afterEach, describe, expect, it } from 'vitest';
import { createGithubConnector } from '../adapters/github/connector.js';
import { withFlags, type MergeState, type Requirements } from '../adapters/github/pull-request.js';

// F05 T004 (D5 adopted): which checks GitHub says are required for a PR comes from GitHub's own flag, readable without admin rights, and
// the branch protection read only adds what no flag can say. Against the readiness scenario, which hides protection from the token on some repos.

const open: MockGithub[] = [];
afterEach(async () => {
  while (open.length > 0) await open.pop()?.close();
});
const tokens: TokenSource = { getToken: () => Promise.resolve(new Secret('mock-token-priya')) };

async function start(over: { fetch?: typeof fetch } = {}) {
  const logs = memoryDestination();
  const mock = await createMockGithub({ scenario: loadScenario('readiness'), logDestination: memoryDestination() });
  open.push(mock);
  const url = await mock.listen(0);
  const src: SourceRef = { sourceId: 'gh-1', baseUrl: url, edition: 'github.com' };
  const connector = createGithubConnector({
    logs: createLoggerFactory({ destination: logs, level: 'debug' }),
    ...(over.fetch === undefined ? {} : { fetch: over.fetch }),
    endpoints: (base: string) => ({ rest: base, graphql: `${base}/graphql` }),
  });
  const { reads } = connector.create(src, tokens);
  const host = new URL(url).host;
  return { mock, reads, logs, key: (repo: string, n: number) => `gh:${host}/contoso/${repo}#${n}` as PrKey };
}

const flags = (d: { checks: readonly { name: string; required: boolean }[] }) => Object.fromEntries(d.checks.map((c) => [c.name, c.required]));

describe('required checks from GitHub itself', () => {
  it('marks required checks when the token cannot read the branch protection', async () => {
    const { reads, key, mock } = await start();
    const hidden = await mock.app.inject({ method: 'GET', url: '/repos/contoso/rd-hidden-bare/branches/main/protection', headers: { authorization: 'Bearer mock-token-priya' } });
    expect(hidden.statusCode).toBe(403);
    const d = await reads.getPrDetail(key('rd-hidden-bare', 1));
    expect(flags(d)).toEqual({ 'ci/build': true, 'ci/lint': true });
    expect(d.policies.find((p) => p.name === 'Required status checks')).toMatchObject({ kind: 'build', blocking: true, state: 'satisfied' });
  });

  it('marks a check that is not required as optional', async () => {
    const { reads, key } = await start();
    const d = await reads.getPrDetail(key('rd-classic', 4));
    expect(flags(d)).toEqual({ 'ci/build': true, 'ci/lint': true, 'ci/e2e': false });
  });

  it('asks with the PR\'s own number, in the one query that also reads the threads', async () => {
    const { reads, key, mock } = await start();
    mock.requestLog.clear();
    await reads.getPrDetail(key('rd-classic', 4));
    const asked = mock.requestLog.list().filter((r) => r.graphql !== undefined);
    expect(asked).toHaveLength(1);
    expect(asked[0]?.graphql?.query).toContain('isRequired(pullRequestNumber: $number)');
    expect(asked[0]?.graphql?.variables).toMatchObject({ number: 4, withState: true });
    expect(mock.requestLog.list().every((r) => r.method === 'GET' || r.path.endsWith('/graphql'))).toBe(true);
  });

  it('reads a PR with no checks as having none, not as rules that could not be read', async () => {
    const { reads, key } = await start();
    const d = await reads.getPrDetail(key('rd-norules', 1));
    expect(d.checks).toEqual([]);
    expect(d.policies).toEqual([]);
  });

  it('falls back to the protection and rulesets, and says so in the log, when GraphQL does not know the field', async () => {
    const refuse: typeof fetch = async (input, init) => {
      const body = typeof init?.body === 'string' ? init.body : '';
      if (body.includes('withState')) return new Response(JSON.stringify({ errors: [{ message: "Field 'isRequired' doesn't exist on type 'CheckRun'" }] }), { status: 200, headers: { 'content-type': 'application/json' } });
      return fetch(input, init);
    };
    const { reads, key, logs } = await start({ fetch: refuse });
    const d = await reads.getPrDetail(key('rd-classic', 1));
    expect(flags(d)).toEqual({ 'ci/build': true, 'ci/lint': true });
    expect(logs.text()).toContain('github.mergestate.unavailable');
  });
});

describe('withFlags', () => {
  const req = (...names: string[]): Requirements => ({ checks: new Set(names), approvals: 1, threadResolution: false, codeOwners: false });
  const state = (required: [string, boolean][], headSha = 'h'): MergeState => ({ reviewDecision: null, mergeStateStatus: 'CLEAN', autoMerge: false, headSha, required: new Map(required), complete: true, noChecks: false });

  it('adds a flagged check and drops one GitHub says is not required, keeping what only the protection names', () => {
    const out = withFlags(req('build', 'never-reported', 'moved'), state([['lint', true], ['moved', false]]), 'h');
    expect([...out.checks].sort()).toEqual(['build', 'lint', 'never-reported']);
    expect(out.approvals).toBe(1);
  });

  it('ignores an answer about another commit, and an answer that is not there', () => {
    const r = req('build');
    expect(withFlags(r, state([['lint', true]], 'older'), 'h')).toBe(r);
    expect(withFlags(r, undefined, 'h')).toBe(r);
  });
});
