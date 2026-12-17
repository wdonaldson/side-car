/* eslint-disable @typescript-eslint/no-explicit-any */
import type { SourceRef, TokenSource } from '@prdash/contracts';
import { Secret, createLoggerFactory, memoryDestination } from '@prdash/core';
import { createMockAdo, type MockAdo } from '@prdash/mock-ado';
import { loadScenario } from '@prdash/mock-shared';
import { afterEach, describe, expect, it } from 'vitest';
import { createAdoConnector } from '../adapters/ado/connector.js';
import { matchPathPolicies } from '../domain/path-policy.js';

// F01 T012, Azure DevOps half: required-reviewer policies with path filters, as ownership rules, against the mock.

const tokens: TokenSource = { getToken: () => Promise.resolve(new Secret('mock-ado-pat-tomas')) };
const open: MockAdo[] = [];
afterEach(async () => {
  while (open.length > 0) await open.pop()?.close();
});

const scenario = (tweak: (ado: any) => void = () => undefined): unknown => {
  const s = JSON.parse(JSON.stringify(loadScenario('default'))) as any;
  tweak(s.ado);
  return s;
};
const policies = (ado: any): any[] => ado.projects[0].policies;

type Flavor = 'services' | 'server';
async function start(flavor: Flavor, s: unknown = scenario(), over: { fetch?: typeof fetch } = {}) {
  const mock = await createMockAdo({ scenario: s, flavor, logDestination: memoryDestination() });
  open.push(mock);
  const url = await mock.listen(0);
  const src: SourceRef = { sourceId: 'ado-1', baseUrl: `${url}/contoso`, edition: flavor === 'services' ? 'ado-services' : 'ado-server' };
  const logs = memoryDestination();
  const connector = createAdoConnector({ logs: createLoggerFactory({ destination: logs, level: 'debug' }), ...(over.fetch === undefined ? {} : { fetch: over.fetch }) });
  return { mock, logs, reads: connector.create(src, tokens).reads };
}

describe.each<Flavor>(['services', 'server'])('ownership rules, %s flavour', (flavor) => {
  it('returns each path filter of a required-reviewer policy as a rule, owners by sign-in name, blocking as required', async () => {
    const { reads } = await start(flavor);
    expect(await reads.getOwnershipRules('Billing Platform/billing-api', 'main')).toEqual([
      { pattern: '/src/Billing/*', owners: ['jun.takeda@contoso.example'], source: 'path-policy', order: 0, required: true },
    ]);
  });

  it('names a group by the spelling of listTeams and of a group reviewer, and keeps the order of the policies', async () => {
    const s = scenario((ado) => {
      policies(ado).push(
        { id: 8, type: 'required-reviewers', repo: 'billing-api', requiredReviewers: ['Data Team', 'priya-raman'], filenamePatterns: ['/data/*', '/etl/*'], isBlocking: false },
        { id: 9, type: 'required-reviewers', repo: 'billing-api', requiredReviewers: ['Billing Platform Team'] },
      );
    });
    const { reads } = await start(flavor, s);
    const rules = await reads.getOwnershipRules('Billing Platform/billing-api', 'main');
    expect(rules.map((r) => [r.order, r.pattern, r.owners, r.required])).toEqual([
      [0, '/src/Billing/*', ['jun.takeda@contoso.example'], true],
      [1, '/data/*', ['[Billing Platform]\\Data Team', 'priya.raman@contoso.example'], false],
      [1, '/etl/*', ['[Billing Platform]\\Data Team', 'priya.raman@contoso.example'], false],
      [2, '*', ['[Billing Platform]\\Billing Platform Team'], true],
    ]);
    const teams: string[] = [];
    for await (const t of reads.listTeams(`ado:${'unused'}`)) teams.push(t.name);
    expect(teams).toEqual(expect.arrayContaining(['[Billing Platform]\\Data Team']));
  });

  it('puts a policy in play for the paths it filters, through matchPathPolicies', async () => {
    const { reads } = await start(flavor);
    const rules = await reads.getOwnershipRules('Billing Platform/billing-api', 'main');
    expect(matchPathPolicies(rules, 'src/Billing/Rounding.cs').map((m) => m.owners)).toEqual([['jun.takeda@contoso.example']]);
    expect(matchPathPolicies(rules, 'tests/a.cs')).toEqual([]);
  });

  it('leaves out a policy that is switched off, one for another branch or repository, and one of another type', async () => {
    const s = scenario((ado) => {
      policies(ado).push(
        { id: 8, type: 'required-reviewers', repo: 'billing-api', requiredReviewers: ['priya-raman'], filenamePatterns: ['/off/*'], isEnabled: false },
        { id: 9, type: 'required-reviewers', repo: 'billing-api', requiredReviewers: ['priya-raman'], filenamePatterns: ['/release/*'], branch: 'release' },
        { id: 10, type: 'required-reviewers', repo: 'jobs', requiredReviewers: ['priya-raman'], filenamePatterns: ['/jobs/*'] },
      );
    });
    const { reads } = await start(flavor, s);
    expect((await reads.getOwnershipRules('Billing Platform/billing-api', 'main')).map((r) => r.pattern)).toEqual(['/src/Billing/*']);
    expect((await reads.getOwnershipRules('Billing Platform/billing-api', 'release')).map((r) => r.pattern)).toEqual(['/release/*']);
    expect((await reads.getOwnershipRules('Billing Platform/billing-api', 'refs/heads/release')).map((r) => r.pattern)).toEqual(['/release/*']);
    expect((await reads.getOwnershipRules('Billing Platform/jobs', 'main')).map((r) => r.pattern)).toEqual(['/jobs/*']);
  });

  it('reads a commit id as the default branch, and a repository with no such policy as no rules', async () => {
    const { reads } = await start(flavor);
    expect(await reads.getOwnershipRules('Billing Platform/billing-api', 'a'.repeat(40))).toHaveLength(1);
    expect(await reads.getOwnershipRules('Billing Platform/billing-api', 'no-such-branch')).toEqual([]);
  });

  it('keeps an identity it cannot resolve as its id rather than failing', async () => {
    const real = globalThis.fetch;
    const wrapped: typeof fetch = (input, init) => (new URL(String(input)).pathname.endsWith('/identities') ? Promise.resolve(new Response('{}', { status: 403 })) : real(input, init));
    const { reads, logs } = await start(flavor, scenario(), { fetch: wrapped });
    const rules = await reads.getOwnershipRules('Billing Platform/billing-api', 'main');
    expect(rules[0]?.owners[0]).toMatch(/^[0-9a-f-]{36}$/);
    expect(logs.text()).toContain('ado.ownership.unresolved');
  });

  it('reads only, and asks the policy service for the repository, the branch and the type', async () => {
    const { mock, reads } = await start(flavor);
    await reads.getOwnershipRules('Billing Platform/billing-api', 'main');
    const log = mock.requestLog.list();
    expect(log.every((r) => r.method === 'GET' && r.status === 200)).toBe(true);
    const q = String(log.find((r) => r.path.endsWith('/policy/configurations'))?.query);
    expect(q).toContain('refName=refs%2Fheads%2Fmain');
    expect(q).toContain('policyType=fd2167ab-b0be-447a-8ec8-39368250530e');
    expect(mock.writeLog.list()).toEqual([]);
  });

  it('refuses a repo that is not project/repository before any request, and says not-found for one that is not there', async () => {
    const { mock, reads } = await start(flavor);
    mock.requestLog.clear();
    for (const repo of ['billing-api', '../x', 'a/b/c']) await expect(reads.getOwnershipRules(repo, 'main'), repo).rejects.toThrow(/project\/repository/);
    expect(mock.requestLog.list()).toEqual([]);
    await expect(reads.getOwnershipRules('Billing Platform/nope', 'main')).rejects.toMatchObject({ code: 'not-found' });
  });
});
