import type { TeamDto } from '@prdash/contracts';
import { ConnectorFailure } from '../../domain/errors.js';
import type { AdoClient } from './client.js';
import { GraphDescriptor, GraphGroupList, GraphMembershipList, IdentityList, parseResponse } from './schema.js';

/**
 * Security groups through the Graph API (F01 T040): the groups of a project that are not teams (`Contributors`, `Readers`, or
 * any group a required-reviewer policy names), with the people directly in them. The Graph API is the hosted service's, on
 * its own host, and needs a PAT with the identity read scope: without it everything here answers "not readable", never a failure
 * of the sync. A group inside a group is followed (`Contributors` holds the project team, which holds the people), so a person counts as
 * a member of every group above them; a nested group is never counted as a person. The walk stops at a cycle, at `MAX_DEPTH` levels and
 * at `MAX_READS` reads per project: a group it could not read in full has no member list at all (unknown), never a short one.
 */
const DENIED = new Set(['no-access', 'sso-required', 'not-found']);
const BATCH = 50;
/** How many groups deep a group in a group in a group is followed. */
export const MAX_DEPTH = 5;
/** How many membership reads one project's groups may cost together, so a deep tree cannot spend the request budget. */
export const MAX_READS = 120;
/** The Graph descriptors of groups (`vssgp.` Azure DevOps, `aadgp.` Entra); the others (`aad.`, `msa.`, `svc.`) are accounts. */
const GROUP_DESCRIPTOR = /^(?:vssgp|aadgp)\./;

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

interface Walk {
  nameOf: ReadonlyMap<string, string>;
  budget: { reads: number };
  /** The finished answers, for a group read as a member of several others. Only an answer no cycle cut short is kept. */
  done: Map<string, string[] | undefined>;
}

/**
 * The people in a group, through the groups inside it. `people` is undefined when the walk could not finish (too deep, too many reads),
 * and `cut` says a cycle was met, so the answer is right for the group asked but is not kept for the groups inside the cycle.
 */
async function membersOf(client: AdoClient, descriptor: string, trail: readonly string[], walk: Walk): Promise<{ people: string[] | undefined; cut: boolean }> {
  if (trail.includes(descriptor)) return { people: [], cut: true }; // a group already being read adds nobody new
  if (walk.done.has(descriptor)) return { people: walk.done.get(descriptor), cut: false };
  if (trail.length >= MAX_DEPTH || walk.budget.reads >= MAX_READS) return { people: undefined, cut: false };
  walk.budget.reads += 1;
  const name = walk.nameOf.get(descriptor) ?? 'a group';
  const what = `the members of ${name}`;
  const memberships = parseResponse(GraphMembershipList, what, await (await client.get(`/graph/memberships/${encodeURIComponent(descriptor)}`, { ...asked, what, query: { direction: 'down' } })).json()).value;
  const accounts = memberships.map((m) => m.memberDescriptor).filter((d) => !GROUP_DESCRIPTOR.test(d));
  const inside = memberships.map((m) => m.memberDescriptor).filter((d) => GROUP_DESCRIPTOR.test(d));
  const people = new Set(await logins(client, accounts, what));
  let cut = false;
  for (const nested of inside) {
    const found = await membersOf(client, nested, [...trail, descriptor], walk);
    cut = cut || found.cut;
    if (found.people === undefined) {
      if (!cut) walk.done.set(descriptor, undefined);
      return { people: undefined, cut };
    }
    for (const p of found.people) people.add(p);
  }
  const out = [...people];
  if (!cut || trail.length === 0) walk.done.set(descriptor, out);
  return { people: out, cut };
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
    const nameOf = new Map(groups.map((g) => [g.descriptor, g.name]));
    const budget = { reads: 0 };
    const done = new Map<string, string[] | undefined>();
    const out: TeamDto[] = [];
    for (const g of groups) {
      if (skip.has(g.name)) continue;
      let members: string[] | undefined;
      try {
        members = (await membersOf(client, g.descriptor, [], { nameOf, budget, done })).people;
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
