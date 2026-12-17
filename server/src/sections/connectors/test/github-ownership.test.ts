/* eslint-disable @typescript-eslint/no-explicit-any */
import type { SourceRef, TokenSource } from '@prdash/contracts';
import { Secret, createLoggerFactory, memoryDestination } from '@prdash/core';
import { createMockGithub, type MockGithub } from '@prdash/mock-github';
import { loadScenario } from '@prdash/mock-shared';
import { afterEach, describe, expect, it } from 'vitest';
import { createGithubConnector } from '../adapters/github/connector.js';
import { matchCodeowners } from '../domain/codeowners.js';

// F01 T012 (GitHub half): the connector reads CODEOWNERS into ordered rules, from the first place GitHub looks, and says
// whether an owner's review is required from the default branch's protection or rulesets. Against the mock GitHub.

const open: MockGithub[] = [];
afterEach(async () => {
  while (open.length > 0) await open.pop()?.close();
});
const tokens: TokenSource = { getToken: () => Promise.resolve(new Secret('mock-token-priya')) };

const scenario = (tweak: (s: any) => void = () => undefined): unknown => {
  const s = JSON.parse(JSON.stringify(loadScenario('default'))) as any;
  tweak(s);
  return s;
};
const repoOf = (s: any, name: string): any => s.repos.find((r: any) => r.name === name);

async function start(layout: 'github.com' | 'ghes', s: unknown = scenario()) {
  const logs = memoryDestination();
  const mock = await createMockGithub({ scenario: s, logDestination: memoryDestination() });
  open.push(mock);
  const url = await mock.listen(0);
  const src: SourceRef = { sourceId: 'gh-1', baseUrl: url, edition: layout };
  const connector = createGithubConnector({
    logs: createLoggerFactory({ destination: logs, level: 'debug' }),
    ...(layout === 'github.com' ? { endpoints: (base: string) => ({ rest: base, graphql: `${base}/graphql` }) } : {}),
  });
  return { mock, logs, reads: connector.create(src, tokens).reads };
}

describe.each(['github.com', 'ghes'] as const)('ownership rules, %s layout', (layout) => {
  it('returns the file as ordered rules with owners as logins and org/team names', async () => {
    const { reads } = await start(layout);
    const rules = await reads.getOwnershipRules('contoso/web-app', 'main');
    expect(rules.map((r) => [r.order, r.pattern, r.owners])).toEqual([
      [0, '*', ['contoso/web']],
      [1, '/package.json', ['contoso/platform']],
      [2, '/package-lock.json', ['contoso/platform']],
      [3, '/scripts/', ['contoso/platform']],
      [4, '/src/billing/', ['contoso/billing']],
    ]);
    expect(rules.every((r) => r.source === 'codeowners' && r.required === false)).toBe(true);
  });

  it('lets the last matching rule decide, and the owners name teams listTeams knows', async () => {
    const { reads } = await start(layout);
    const rules = await reads.getOwnershipRules('contoso/web-app', 'main');
    expect(matchCodeowners(rules, 'src/billing/rate.ts')?.owners).toEqual(['contoso/billing']);
    expect(matchCodeowners(rules, 'src/queue/a.ts')?.owners).toEqual(['contoso/web']);
    const teams: string[] = [];
    for await (const t of reads.listTeams(`gh:${'x'}/contoso`.replace('x', 'unused'))) teams.push(t.name);
    expect(teams).toEqual(expect.arrayContaining(['contoso/web', 'contoso/platform', 'contoso/billing']));
  });

  it('finds the file at the root when there is none in .github, and nothing when there is none at all', async () => {
    const { reads } = await start(layout);
    expect((await reads.getOwnershipRules('contoso/billing-api', 'main')).map((r) => r.pattern)).toEqual(['*', '/infra/']);
    const none = await start(layout, scenario((s) => { delete repoOf(s, 'jobs').files['.github/CODEOWNERS']; }));
    expect(await none.reads.getOwnershipRules('contoso/jobs', 'main')).toEqual([]);
    expect(await none.reads.getOwnershipRules('contoso/missing', 'main')).toEqual([]);
  });

  it('prefers .github/CODEOWNERS over the root and docs, as GitHub does', async () => {
    const both = await start(layout, scenario((s) => {
      const f = repoOf(s, 'web-app').files;
      f['CODEOWNERS'] = '* @root\n';
      f['docs/CODEOWNERS'] = '* @docs\n';
    }));
    expect((await both.reads.getOwnershipRules('contoso/web-app', 'main'))[0]?.owners).toEqual(['contoso/web']);
    const docsOnly = await start(layout, scenario((s) => {
      const f = repoOf(s, 'jobs').files;
      delete f['.github/CODEOWNERS'];
      f['docs/CODEOWNERS'] = '* @docs-team\n';
    }));
    expect((await docsOnly.reads.getOwnershipRules('contoso/jobs', 'main'))[0]?.owners).toEqual(['docs-team']);
  });

  it('marks rules required when branch protection or a ruleset requires a code owner review, and not otherwise', async () => {
    const prot = await start(layout, scenario((s) => { repoOf(s, 'web-app').branchProtection = { codeOwnerReview: true }; }));
    expect((await prot.reads.getOwnershipRules('contoso/web-app', 'main')).every((r) => r.required)).toBe(true);
    const ruleset = await start(layout, scenario((s) => { repoOf(s, 'web-app').rulesets = [{ name: 'owners', codeOwnerReview: true }]; }));
    expect((await ruleset.reads.getOwnershipRules('contoso/web-app', 'main')).every((r) => r.required)).toBe(true);
    const neither = await start(layout, scenario((s) => { repoOf(s, 'web-app').branchProtection = { requiredApprovals: 1 }; }));
    expect((await neither.reads.getOwnershipRules('contoso/web-app', 'main')).some((r) => r.required)).toBe(false);
  });

  it('still returns the rules, not required, when protection is hidden from the token', async () => {
    const { reads } = await start(layout, scenario((s) => { const r = repoOf(s, 'web-app'); r.branchProtection = { codeOwnerReview: true }; r.protectionHidden = true; }));
    const rules = await reads.getOwnershipRules('contoso/web-app', 'main');
    expect(rules).toHaveLength(5);
    expect(rules.some((r) => r.required)).toBe(false);
  });

  it('skips the lines GitHub skips, logs their numbers and never their content, and reads without writing', async () => {
    const { reads, logs, mock } = await start(layout, scenario((s) => { repoOf(s, 'web-app').files['.github/CODEOWNERS'] = '* @contoso/web\n/x not-an-owner-secret-word\n!/y @a\n/z @b\n'; }));
    const rules = await reads.getOwnershipRules('contoso/web-app', 'main');
    expect(rules.map((r) => r.pattern)).toEqual(['*', '/z']);
    expect(logs.text()).toContain('github.codeowners.skipped');
    expect(logs.text()).not.toContain('not-an-owner-secret-word');
    expect(mock.writeLog.list()).toEqual([]);
  });

  it('refuses a repo that is not owner/name before any request', async () => {
    const { reads, mock } = await start(layout);
    mock.requestLog.clear();
    await expect(reads.getOwnershipRules('../etc', 'main')).rejects.toThrow(/owner\/name/);
    expect(mock.requestLog.list()).toEqual([]);
  });
});
