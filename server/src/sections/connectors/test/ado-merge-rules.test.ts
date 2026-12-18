import type { PrKey, SourceRef, TokenSource } from '@prdash/contracts';
import { Secret, createLoggerFactory, memoryDestination } from '@prdash/core';
import { createMockAdo, type MockAdo } from '@prdash/mock-ado';
import { loadScenario } from '@prdash/mock-shared';
import { afterEach, describe, expect, it } from 'vitest';
import { createAdoConnector } from '../adapters/ado/connector.js';

// F05 T005: what the Azure DevOps connector reads of a branch's policies (the minimum reviewers' count, whether the author counts and whether a push
// resets votes; the required reviewers with their path filter; the comment policy), and that a policy read that fails is `unreadable`, not "no
// policies". Over the readiness scenario, which has one repository per case.

const open: MockAdo[] = [];
afterEach(async () => {
  while (open.length > 0) await open.pop()?.close();
});
const tokens: TokenSource = { getToken: () => Promise.resolve(new Secret('mock-ado-pat-tomas')) };
const LAB = 'Readiness Lab';

async function start(over: { fetch?: typeof fetch } = {}) {
  const mock = await createMockAdo({ scenario: loadScenario('readiness'), flavor: 'services', logDestination: memoryDestination() });
  open.push(mock);
  const url = await mock.listen(0);
  const src: SourceRef = { sourceId: 'ado-1', baseUrl: `${url}/contoso`, edition: 'ado-services' };
  const connector = createAdoConnector({ logs: createLoggerFactory({ destination: memoryDestination(), level: 'debug' }), ...(over.fetch === undefined ? {} : { fetch: over.fetch }) });
  const { reads } = connector.create(src, tokens);
  const host = `${new URL(url).host}/contoso`;
  return { mock, reads, key: (repo: string, id: number): PrKey => `ado:${host}/${LAB}/${repo}!${id}` as PrKey };
}

describe('Azure DevOps merge rules', () => {
  it('reads the minimum reviewers: the count, whether the author counts, and that a push resets votes', async () => {
    const { reads, key } = await start();
    const d = await reads.getPrDetail(key('rd-min', 3001));
    expect(d.policies.find((p) => p.kind === 'min-reviewers')).toMatchObject({ approvalsRequired: 2, authorCounts: false, state: 'pending', blocking: true });
    expect(d.mergeRules).toEqual({ state: 'read', staleApprovalsDismissed: true, threadResolutionRequired: false });
  });

  it('reads a required reviewer with the path filter, named as the PR names them', async () => {
    const { reads, key } = await start();
    const d = await reads.getPrDetail(key('rd-req', 3011));
    const policy = d.policies.find((p) => p.kind === 'required-reviewers');
    expect(policy).toMatchObject({ requiredPaths: ['/src/Billing/*'], state: 'pending', requiredReviewers: [{ login: 'jun.takeda@contoso.example' }] });
    expect(policy?.requiredReviewers?.[0]?.reviewerRef).toBe(d.reviewers.find((r) => r.login === 'jun.takeda@contoso.example')?.reviewerRef);
    expect(d.mergeRules).toMatchObject({ state: 'read', staleApprovalsDismissed: false });
    const off = await reads.getPrDetail(key('rd-req', 3012));
    expect(off.policies.find((p) => p.kind === 'required-reviewers')?.state).toBe('not-applicable');
  });

  it('knows that threads must be resolved only when a comment policy is on', async () => {
    const { reads, key } = await start();
    expect((await reads.getPrDetail(key('rd-comments', 3041))).mergeRules).toMatchObject({ state: 'read', threadResolutionRequired: true });
    expect((await reads.getPrDetail(key('rd-nocomment', 3051))).mergeRules).toMatchObject({ state: 'read', threadResolutionRequired: false });
  });

  it('keeps a non-blocking build apart from a blocking one, and a work-item policy', async () => {
    const { reads, key } = await start();
    const d = await reads.getPrDetail(key('rd-builds', 3021));
    expect(d.policies.filter((p) => p.kind === 'build').map((p) => [p.name, p.blocking, p.state])).toEqual(expect.arrayContaining([['optional-ci', false, 'failing'], ['required-ci', true, 'satisfied']]));
    expect(d.checks.map((c) => [c.name, c.required])).toEqual(expect.arrayContaining([['optional-ci', false], ['required-ci', true]]));
    expect((await reads.getPrDetail(key('rd-links', 3031))).policies.find((p) => p.kind === 'work-item')).toMatchObject({ state: 'failing', blocking: true });
  });

  it('says unreadable, with the cause, when the policy evaluations cannot be read, and still returns the PR', async () => {
    const { reads, key, mock } = await start();
    mock.faults.add({ kind: 'server-error', status: 500, pathPrefix: `/contoso/${mock.world.projects[0]?.id}/_apis/policy/evaluations` });
    const d = await reads.getPrDetail(key('rd-min', 3002));
    expect(d.policies).toEqual([]);
    expect(d.mergeRules).toEqual({ state: 'unreadable', cause: 'failed' });
    expect(d.title).toMatch(/Two of two approvals/);
  });

  it('says unreadable with no-access when the credential may not read the policies', async () => {
    const refuse: typeof fetch = async (input, init) => {
      const url = typeof input === 'string' ? input : input instanceof URL ? input.href : input.url;
      if (/policy\/evaluations/.test(url)) return new Response(JSON.stringify({ message: 'TF401019: no permission' }), { status: 403, headers: { 'content-type': 'application/json' } });
      return fetch(input, init);
    };
    const { reads, key } = await start({ fetch: refuse });
    expect((await reads.getPrDetail(key('rd-min', 3001))).mergeRules).toEqual({ state: 'unreadable', cause: 'no-access' });
  });
});
