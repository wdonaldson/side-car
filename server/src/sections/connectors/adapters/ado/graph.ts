import type { TeamDto } from '@prdash/contracts';
import { ConnectorFailure } from '../../domain/errors.js';
import type { AdoClient } from './client.js';
import { GraphDescriptor, GraphGroupList, GraphMembershipList, IdentityList, parseResponse } from './schema.js';

/**
 * Security groups through the Graph API (F01 T040): the groups of a project that are not teams (`Contributors`, `Readers`, or
 * any group a required-reviewer policy names), with the people directly in them. The Graph API is the hosted service's, on
 * its own host, and needs a PAT with the identity read scope: without it everything here answers "not readable", never a failure
 * of the sync. A nested group is not expanded and is not counted as a person.
 */
const DENIED = new Set(['no-access', 'sso-required', 'not-found']);
const BATCH = 50;

const asked = { graph: true, version: 'preview' } as const;

/** Whether this credential may read the Graph API at all: one cheap read of its own descriptor. `undefined` when the edition has none. */
export async function graphReadable(client: AdoClient, userId: string): Promise<boolean> {
  try {
    await client.get(`/graph/descriptors/${encodeURIComponent(userId)}`, { ...asked, what: 'the Graph API' });
    return true;
  } catch (e) {
    if (e instanceof ConnectorFailure && DENIED.has(e.code)) return false;
    throw e;
  }
}

async function logins(client: AdoClient, descriptors: readonly string[], what: string): Promise<string[]> {
  const out: string[] = [];
  for (let i = 0; i < descriptors.length; i += BATCH) {
    const res = await client.get('/identities', { ...asked, what, query: { subjectDescriptors: descriptors.slice(i, i + BATCH).join(',') } });
    for (const id of parseResponse(IdentityList, what, await res.json()).value) {
      if (id === null || id.isContainer === true) continue; // not known to the service, or a nested group: not a person
      const login = id.properties?.Account?.$value ?? id.providerDisplayName;
      if (login !== undefined && login !== '') out.push(login);
    }
  }
  return out;
}

/** A project's security groups with their members, skipping the names in `skip` (its teams, already listed). Undefined when the Graph is not readable. */
export async function readGroups(
  client: AdoClient, project: { id: string; name: string }, skip: ReadonlySet<string>, log: { info(msg: string, f?: Record<string, unknown>): void },
): Promise<TeamDto[] | undefined> {
  const what = `the security groups of ${project.name}`;
  try {
    const scope = parseResponse(GraphDescriptor, what, await (await client.get(`/graph/descriptors/${encodeURIComponent(project.id)}`, { ...asked, what })).json()).value;
    const groups: { descriptor: string; name: string; id: string | undefined }[] = [];
    for await (const page of client.tokenPages('/graph/groups', { ...asked, what, query: { scopeDescriptor: scope } })) {
      for (const g of parseResponse(GraphGroupList, what, page).value) groups.push({ descriptor: g.descriptor, name: g.displayName, id: g.originId });
    }
    const out: TeamDto[] = [];
    for (const g of groups) {
      if (skip.has(g.name)) continue;
      let members: string[] | undefined;
      try {
        const memberships = parseResponse(GraphMembershipList, what, await (await client.get(`/graph/memberships/${encodeURIComponent(g.descriptor)}`, { ...asked, what, query: { direction: 'down' } })).json()).value;
        members = await logins(client, memberships.map((m) => m.memberDescriptor), `the members of ${g.name}`);
      } catch (e) {
        // One group whose members cannot be read (refused, or the service failed for it once) does not lose the other groups: it is
        // listed without members, as a group the Graph would not show. A limit or a refused credential still stops the read.
        if (!(e instanceof ConnectorFailure && (DENIED.has(e.code) || e.code === 'unreachable' || e.code === 'unsupported'))) throw e;
        log.info('ado.group-members.unreadable', { project: project.name, code: e.code });
      }
      out.push({
        platformId: g.id ?? g.descriptor, name: `[${project.name}]\\${g.name}`, kind: 'group', parent: project.id, ...(members === undefined ? {} : { memberLogins: members }),
      });
    }
    return out;
  } catch (e) {
    if (e instanceof ConnectorFailure && DENIED.has(e.code)) {
      log.info('ado.groups.denied', { project: project.name, code: e.code });
      return undefined;
    }
    throw e;
  }
}
