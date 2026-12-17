/* eslint-disable @typescript-eslint/no-explicit-any */
import { loadScenario } from '@prdash/mock-shared';
import { afterEach, describe, expect, it } from 'vitest';
import { start } from './helpers.js';

const open: { close(): Promise<void> }[] = [];
afterEach(async () => {
  while (open.length > 0) await open.pop()?.close();
});

// F05 T001: the readiness scenario's Azure DevOps half; each PR's policy evaluations are what the service would show.
describe('the readiness scenario, Azure DevOps', () => {
  it('shows the policy evaluation each case stands for', async () => {
    const { mock, get } = await start({ scenario: loadScenario('readiness') });
    open.push(mock);
    const expected = (await import('../../scenarios/readiness.expected.json', { with: { type: 'json' } })).default as { ado: Record<string, { evaluations: Record<string, string> }> };
    const project = mock.world.projects[0];
    for (const [id, want] of Object.entries(expected.ado)) {
      const artifact = `vstfs:///CodeReview/CodeReviewId/${project?.id}/${id}`;
      const rows = (await get(`/contoso/${encodeURIComponent(project?.name ?? '')}/_apis/policy/evaluations?artifactId=${encodeURIComponent(artifact)}`, { version: '7.1-preview' })).json<any>().value as { configuration: { id: number }; status: string }[];
      expect(Object.fromEntries(rows.map((r) => [String(r.configuration.id), r.status])), `PR ${id}`).toEqual(want.evaluations);
    }
  });

  it('can fail the evaluations read for one project, so a connector must say the policies are unreadable', async () => {
    const { mock, get } = await start({ scenario: loadScenario('readiness') });
    open.push(mock);
    mock.faults.add({ kind: 'server-error', status: 500, pathPrefix: '/contoso/Readiness%20Lab/_apis/policy/evaluations' });
    const project = mock.world.projects[0];
    const artifact = `vstfs:///CodeReview/CodeReviewId/${project?.id}/3002`;
    const res = await get(`/contoso/Readiness%20Lab/_apis/policy/evaluations?artifactId=${encodeURIComponent(artifact)}`, { version: '7.1-preview' });
    expect(res.status).toBe(500);
    const other = await get(`/contoso/Readiness%20Lab/_apis/git/repositories/rd-min/pullrequests/3002`);
    expect(other.status).toBe(200);
  });

  it('has a required reviewer on a path, a blocking and a non-blocking build, and the work item and comment policies', async () => {
    const { mock, get } = await start({ scenario: loadScenario('readiness') });
    open.push(mock);
    const rows = (await get('/contoso/Readiness%20Lab/_apis/policy/configurations', { version: '7.1' })).json<any>().value as { isBlocking: boolean; type: { displayName: string }; settings: Record<string, unknown> }[];
    const by = (name: string) => rows.filter((r) => r.type.displayName === name);
    expect(by('Required reviewers')[0]?.settings['filenamePatterns']).toEqual(['/src/Billing/*']);
    expect(by('Build').map((r) => r.isBlocking).sort()).toEqual([false, true]);
    expect(by('Minimum number of reviewers').find((r) => r.settings['minimumApproverCount'] === 2)?.settings['resetOnSourcePush']).toBe(true);
    expect(by('Comment requirements')).toHaveLength(1);
    expect(by('Work item linking')).toHaveLength(1);
  });
});
