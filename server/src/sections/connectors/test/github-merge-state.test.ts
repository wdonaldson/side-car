import type { PrKey, SourceRef, TokenSource } from '@prdash/contracts';
import { Secret, createLoggerFactory, memoryDestination } from '@prdash/core';
import { createMockGithub, type MockGithub } from '@prdash/mock-github';
import { loadScenario } from '@prdash/mock-shared';
import { afterEach, describe, expect, it } from 'vitest';
import { createGithubConnector } from '../adapters/github/connector.js';
import { mergeRulesOf, withFlags, type MergeState, type Requirements } from '../adapters/github/pull-request.js';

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

describe('a head commit with more checks than one page (T022)', () => {
  const asked = (mock: MockGithub) => mock.requestLog.list().filter((r) => r.graphql !== undefined);

  it('reads the second page of GraphQL, so a required check on it is flagged required when protection is hidden', async () => {
    const { reads, key, mock } = await start();
    mock.requestLog.clear();
    const d = await reads.getPrDetail(key('rd-many', 1));
    expect(d.checks).toHaveLength(120);
    const required = d.checks.filter((c) => c.required).map((c) => c.name).sort();
    expect(required).toEqual(['ci/job-001', 'ci/job-110']);
    // One detail query with the first hundred, one more for the rest.
    const queries = asked(mock);
    expect(queries).toHaveLength(2);
    expect(queries[1]?.graphql?.query).toContain('PrMergeState');
    expect(queries[1]?.graphql?.variables).toMatchObject({ number: 1, checksAfter: expect.any(String) });
    expect(d.mergeRules?.state).toBe('read');
    expect(d.mergeRules).not.toHaveProperty('checksComplete');
  });

  it('stops after five pages with a warning, and marks as required only what it saw', async () => {
    const { reads, key, mock, logs } = await start();
    mock.requestLog.clear();
    const d = await reads.getPrDetail(key('rd-many-more', 1));
    expect(d.checks).toHaveLength(520);
    // ci/job-510 is required by the hidden protection, on a page that was not read: it is not marked required from a flag nobody gave.
    expect(d.checks.filter((c) => c.required).map((c) => c.name)).toEqual(['ci/job-001']);
    expect(asked(mock)).toHaveLength(5);
    expect(logs.text()).toContain('github.checks.truncated');
    // The answer says the read was cut, so readiness cannot call it ready; a read to the end says nothing.
    expect(d.mergeRules).toMatchObject({ state: 'read', checksComplete: false });
  });

  it('a PR of a hundred checks or fewer needs no second query', async () => {
    const { reads, key, mock } = await start();
    mock.requestLog.clear();
    await reads.getPrDetail(key('rd-classic', 4));
    expect(asked(mock)).toHaveLength(1);
  });
});

describe('withFlags', () => {
  const req = (...names: string[]): Requirements => ({ checks: new Set(names), approvals: 1, threadResolution: false, codeOwners: false, staleDismissed: false, upToDate: false, protection: 'read', rules: 'read' });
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

describe('what was read of the rules', () => {
  it('reads classic protection: the approvals as a number, code owners, stale approvals, up to date and threads', async () => {
    const { reads, key } = await start();
    const d = await reads.getPrDetail(key('rd-classic', 1));
    expect(d.mergeRules).toEqual({ state: 'read', staleApprovalsDismissed: false, upToDateRequired: false, threadResolutionRequired: true });
    expect(d.policies.find((p) => p.kind === 'min-reviewers')).toMatchObject({ approvalsRequired: 1, state: 'satisfied' });
    const stale = await reads.getPrDetail(key('rd-stale', 1));
    expect(stale.mergeRules).toEqual({ state: 'read', staleApprovalsDismissed: true, upToDateRequired: true, threadResolutionRequired: false });
  });

  it('reads a ruleset when the branch is not protected: the settings, and nothing hidden', async () => {
    const { reads, key } = await start();
    const d = await reads.getPrDetail(key('rd-rulesets', 1));
    expect(d.mergeRules).toEqual({ state: 'read', staleApprovalsDismissed: true, upToDateRequired: false, threadResolutionRequired: false });
    expect(d.policies.find((p) => p.kind === 'min-reviewers')?.approvalsRequired).toBe(1);
  });

  it('says partial, with the cause, when protection is hidden and a ruleset answers, and GitHub says the PR is blocked', async () => {
    const { reads, key } = await start();
    const d = await reads.getPrDetail(key('rd-hidden', 1));
    expect(d.mergeRules).toEqual({ state: 'partial', cause: 'no-access' });
    // the ruleset's own requirement is there; the hidden protection's second check and second approval are not
    expect(d.policies.find((p) => p.kind === 'min-reviewers')?.approvalsRequired).toBe(1);
  });

  it('reads the rules as read when protection is hidden but GitHub itself says every requirement is met', async () => {
    const { reads, key } = await start();
    expect((await reads.getPrDetail(key('rd-hidden-bare', 1))).mergeRules).toEqual({ state: 'read' });
  });

  it('keeps a hidden protection partial when GitHub says the PR is blocked and the rules show nothing that blocks it', async () => {
    const { reads, key } = await start();
    const d = await reads.getPrDetail(key('rd-hidden-bare', 2));
    expect(d.mergeRules).toEqual({ state: 'partial', cause: 'no-access' });
    expect(flags(d)).toEqual({ 'ci/build': true });
  });

  it('does not take "branch not protected" for no rules when GitHub says the PR is blocked', async () => {
    const { reads, key } = await start();
    const blocked = await reads.getPrDetail(key('rd-rulesets', 2));
    expect(blocked.mergeRules).toEqual({ state: 'partial', cause: 'not-found', staleApprovalsDismissed: true });
    const clean = await reads.getPrDetail(key('rd-norules', 1));
    expect(clean.mergeRules).toEqual({ state: 'read', staleApprovalsDismissed: false, upToDateRequired: false, threadResolutionRequired: false });
  });

  it('says unreadable, not "nothing required", when neither source answers', async () => {
    const refuse: typeof fetch = async (input, init) => {
      const url = typeof input === 'string' ? input : input instanceof URL ? input.href : input.url;
      if (/\/rules\/branches\//.test(url)) return new Response(JSON.stringify({ message: 'Resource not accessible by personal access token' }), { status: 403, headers: { 'content-type': 'application/json' } });
      return fetch(input, init);
    };
    const { reads, key } = await start({ fetch: refuse });
    expect((await reads.getPrDetail(key('rd-hidden-bare', 2))).mergeRules).toEqual({ state: 'unreadable', cause: 'no-access' });
  });
});

describe('mergeRulesOf', () => {
  const req = (over: Partial<Requirements> = {}): Requirements => ({ checks: new Set(), approvals: 0, threadResolution: false, codeOwners: false, staleDismissed: false, upToDate: false, protection: 'read', rules: 'read', ...over });
  const merge = (mergeStateStatus: string, headSha = 'h'): MergeState => ({ reviewDecision: null, mergeStateStatus, autoMerge: false, headSha, required: new Map(), complete: true, noChecks: false });

  it('a branch with no rules, read from every source, is read with nothing on', () => {
    expect(mergeRulesOf(req({ protection: 'none' }), merge('CLEAN'), 'h')).toEqual({ state: 'read', staleApprovalsDismissed: false, upToDateRequired: false, threadResolutionRequired: false });
  });

  it('ignores a merge state about another commit', () => {
    expect(mergeRulesOf(req({ protection: 'denied', denied: 'no-access' }), merge('CLEAN', 'older'), 'h')).toEqual({ state: 'partial', cause: 'no-access' });
    expect(mergeRulesOf(req({ protection: 'denied', denied: 'no-access' }), undefined, 'h')).toEqual({ state: 'partial', cause: 'no-access' });
  });

  it('a setting a source turned on is known even when another source could not be read', () => {
    expect(mergeRulesOf(req({ rules: 'denied', denied: 'no-access', upToDate: true }), undefined, 'h')).toEqual({ state: 'partial', cause: 'no-access', upToDateRequired: true });
  });
});
