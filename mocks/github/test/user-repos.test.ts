/* eslint-disable @typescript-eslint/no-explicit-any */
import { describe, expect, it } from 'vitest';
import { defaultScenarioJson, start } from './helpers.js';

// F01 T008 follow-up, mock first (ADR-0022): repositories in a user's own namespace, and ones they collaborate on, which no
// organisation lists. `org` in a scenario repo may name a user; GitHub's `/user/repos` is how those are found.

const scenario = (): any => {
  const s = defaultScenarioJson() as any;
  s.repos.push(
    { org: 'priya-raman', name: 'dotfiles', private: false },
    { org: 'priya-raman', name: 'notes' },
    { org: 'tomas-berg', name: 'tools', collaborators: ['priya-raman'] },
    { org: 'tomas-berg', name: 'secret' },
  );
  return s;
};

describe('user-owned repositories', () => {
  it('lists the viewer\'s own repos and the ones they collaborate on at /user/repos, with the owner as a User', async () => {
    const { get } = await start({ scenario: scenario() });
    const repos = (await get('/user/repos?affiliation=owner,collaborator')).json<any[]>();
    expect(repos.map((r) => r.full_name).sort()).toEqual(['priya-raman/dotfiles', 'priya-raman/notes', 'tomas-berg/tools']);
    const mine = repos.find((r) => r.full_name === 'priya-raman/dotfiles');
    expect(mine.owner).toMatchObject({ login: 'priya-raman', type: 'User', node_id: expect.stringMatching(/\S/) });
  });

  it('narrows by affiliation: owner only, collaborator only, or organisation_member (the org repos)', async () => {
    const { get } = await start({ scenario: scenario() });
    const names = async (q: string) => (await get(`/user/repos?affiliation=${q}`)).json<any[]>().map((r) => r.full_name).sort();
    expect(await names('owner')).toEqual(['priya-raman/dotfiles', 'priya-raman/notes']);
    expect(await names('collaborator')).toEqual(['tomas-berg/tools']);
    expect(await names('organization_member')).toEqual(['contoso/billing-api', 'contoso/jobs', 'contoso/web-app']);
  });

  it('gives organisation repos an owner of type Organization with a node id, and paginates', async () => {
    const { get } = await start({ scenario: scenario() });
    const page = await get('/user/repos?affiliation=owner,collaborator,organization_member&per_page=2');
    expect(page.json<any[]>()).toHaveLength(2);
    expect(String(page.headers['link'])).toContain('rel="next"');
    const org = (await get('/orgs/contoso/repos')).json<any[]>()[0];
    expect(org.owner).toMatchObject({ login: 'contoso', type: 'Organization', node_id: expect.stringMatching(/\S/) });
  });

  it('has no /orgs/<user>/repos: a user is not an organisation', async () => {
    const { get } = await start({ scenario: scenario() });
    expect((await get('/orgs/priya-raman/repos')).status).toBe(404);
  });

  it('keeps a user-owned repo out of every org listing, and rejects a repo owner that is neither org nor user', async () => {
    const { get } = await start({ scenario: scenario() });
    expect((await get('/orgs/contoso/repos')).json<any[]>().map((r) => r.name).sort()).toEqual(['billing-api', 'jobs', 'web-app']);
    const bad = scenario();
    bad.repos.push({ org: 'nobody', name: 'x' });
    await expect(start({ scenario: bad })).rejects.toThrow(/unknown org/);
  });

  it('serves it under the Enterprise Server prefix', async () => {
    const { get } = await start({ scenario: scenario() });
    expect((await get('/api/v3/user/repos?affiliation=owner')).json<any[]>()).toHaveLength(2);
  });
});
