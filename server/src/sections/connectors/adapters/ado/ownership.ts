import type { OwnershipRule } from '@prdash/contracts';
import type { Static } from '@sinclair/typebox';
import { ConnectorFailure } from '../../domain/errors.js';
import type { AdoClient } from './client.js';
import { isName } from './names.js';
import { PolicyList, IdentityList, RepoSummary, parseResponse } from './schema.js';

/** The policy type id of "Required reviewers". */
export const REQUIRED_REVIEWERS = 'fd2167ab-b0be-447a-8ec8-39368250530e';

const SHA = /^[0-9a-f]{40}$/i;

/**
 * The required-reviewer policies of a repository's branch as ordered rules (F01 T012). `ref` is the branch a PR targets;
 * a commit id or nothing readable means the repository's default branch. Owners are the reviewers' sign-in names and the
 * `[Project]\Team` names of groups, so they match `Reviewer.login` and `TeamDto.name`; one that cannot be resolved stays
 * its id. A policy that is switched off is not a requirement.
 */
export async function readOwnershipRules(client: AdoClient, repo: string, ref: string, log: { info(msg: string, f?: Record<string, unknown>): void }): Promise<OwnershipRule[]> {
  const [project, name, ...rest] = repo.split('/');
  if (project === undefined || name === undefined || rest.length > 0 || !isName(project) || !isName(name)) throw new Error('getOwnershipRules: repo must be project/repository');
  const what = `${repo}`;
  const info = parseResponse(RepoSummary, what, await (await client.get(`/git/repositories/${encodeURIComponent(name)}`, { project, what })).json());
  const refName = SHA.test(ref) || ref === '' ? info.defaultBranch : ref.startsWith('refs/') ? ref : `refs/heads/${ref}`;
  if (refName === undefined) return [];

  const configs: Policy[] = [];
  for await (const page of client.tokenPages('/policy/configurations', { project, what: `the policies of ${what}`, query: { repositoryId: info.id, refName, policyType: REQUIRED_REVIEWERS } })) {
    configs.push(...parseResponse(PolicyList, `the policies of ${what}`, page).value);
  }
  const live = configs.filter((c) => c.isEnabled !== false && c.isDeleted !== true && c.type.id.toLowerCase() === REQUIRED_REVIEWERS).sort((a, b) => a.id - b.id);
  const ids = [...new Set(live.flatMap((c) => c.settings.requiredReviewerIds ?? []))];
  const names = await resolve(client, ids, what, log);

  const rules: OwnershipRule[] = [];
  live.forEach((c, order) => {
    const patterns = (c.settings.filenamePatterns ?? []).filter((p) => p !== '');
    const owners = (c.settings.requiredReviewerIds ?? []).map((id) => names.get(id) ?? id);
    for (const pattern of patterns.length === 0 ? ['*'] : patterns) rules.push({ pattern, owners, source: 'path-policy', order, required: c.isBlocking === true });
  });
  return rules;
}

type Policy = Static<typeof PolicyList>['value'][number];

/** Identity ids to the names reviewers carry; unreadable identities are left out (the caller keeps their ids). */
async function resolve(client: AdoClient, ids: readonly string[], what: string, log: { info(msg: string, f?: Record<string, unknown>): void }): Promise<Map<string, string>> {
  const out = new Map<string, string>();
  for (let i = 0; i < ids.length; i += 50) {
    const chunk = ids.slice(i, i + 50);
    try {
      const res = await client.get('/identities', { version: 'preview', what: `the reviewers of ${what}`, query: { identityIds: chunk.join(',') } });
      for (const id of parseResponse(IdentityList, `the reviewers of ${what}`, await res.json()).value) {
        if (id === null) continue; // an identity the service does not know
        const account = id.properties?.Account?.$value;
        const group = id.isContainer === true;
        const label = group ? id.providerDisplayName : (account ?? id.providerDisplayName);
        if (label !== undefined && label !== '') out.set(id.id, label);
      }
    } catch (e) {
      if (e instanceof ConnectorFailure && (e.code === 'no-access' || e.code === 'not-found')) {
        log.info('ado.ownership.unresolved', { code: e.code, ids: chunk.length });
        continue;
      }
      throw e;
    }
  }
  return out;
}
