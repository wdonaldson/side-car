import { POLICY_TYPES, evaluate, guards, policySettings } from './policies.js';
import type { World, WorldWorkItem, WorldComment, WorldIteration, WorldPolicy, WorldPr, WorldProject, WorldRepo, WorldReviewer, WorldTeam, WorldThread } from './world.js';
import { guid } from './world.js';

/** Azure DevOps-shaped JSON for the world's objects. `Ctx` carries the URL base of the request. */

export interface Ctx {
  /** `http://host` */
  base: string;
  world: World;
}

type Json = Record<string, unknown>;

const api = (c: Ctx, project?: WorldProject): string => `${c.base}/${c.world.org}${project ? `/${project.id}` : ''}/_apis`;
/** A group's descriptor (`vssgp.` and the id), a project's (`scp.`), a person's (`aad.`): each carries its id, so the mock can read it back. */
export const groupDescriptor = (id: string): string => `vssgp.${Buffer.from(id).toString('base64url')}`;
export const projectDescriptor = (id: string): string => `scp.${Buffer.from(id).toString('base64url')}`;
export const idOfDescriptor = (d: string): string => Buffer.from(d.slice(d.indexOf('.') + 1), 'base64url').toString('utf8');
const descriptor = (id: string, service = false): string => `${service ? 'svc' : 'aad'}.${Buffer.from(id).toString('base64url')}`;

export function identityRef(c: Ctx, key: string): Json {
  const i = c.world.identities.get(key);
  const id = i?.id ?? guid(`identity:${key}`);
  return {
    displayName: i?.displayName ?? key,
    url: `${c.base}/${c.world.org}/_apis/Identities/${id}`,
    _links: { avatar: { href: `${c.base}/${c.world.org}/_apis/GraphProfile/MemberAvatars/${descriptor(id)}` } },
    id,
    uniqueName: i?.uniqueName ?? key,
    imageUrl: `${c.base}/${c.world.org}/_api/_common/identityImage?id=${id}`,
    descriptor: descriptor(id, i?.service === true),
  };
}

export function identityJson(c: Ctx, key: string): Json {
  const i = c.world.identities.get(key);
  const id = i?.id ?? guid(`identity:${key}`);
  return {
    id,
    descriptor: descriptor(id),
    subjectDescriptor: descriptor(id),
    providerDisplayName: i?.displayName ?? key,
    customDisplayName: i?.displayName ?? key,
    isActive: true,
    isContainer: false,
    members: [],
    memberOf: [],
    memberIds: [],
    properties: {
      SchemaClassName: { $type: 'System.String', $value: i?.service ? 'Service' : 'User' },
      Account: { $type: 'System.String', $value: i?.uniqueName ?? key },
    },
    resourceVersion: 2,
    metaTypeId: 0,
  };
}

export function teamIdentityJson(c: Ctx, project: WorldProject, team: WorldTeam): Json {
  return {
    id: team.id,
    descriptor: groupDescriptor(team.id),
    providerDisplayName: `[${project.name}]\\${team.name}`,
    isActive: true,
    isContainer: true,
    members: team.members.map((m) => descriptor(c.world.identities.get(m)?.id ?? m)),
    memberOf: [],
    memberIds: team.members.map((m) => c.world.identities.get(m)?.id ?? m),
    properties: { SchemaClassName: { $type: 'System.String', $value: 'Group' } },
    resourceVersion: 2,
    metaTypeId: 255,
  };
}

/** A security group or team as the Graph API shows it. */
export function graphGroupJson(c: Ctx, project: WorldProject, g: WorldTeam): Json {
  return {
    subjectKind: 'group', descriptor: groupDescriptor(g.id), displayName: g.name, principalName: `[${project.name}]\\${g.name}`, domain: `vstfs:///Classification/TeamProject/${project.id}`,
    origin: 'vsts', originId: g.id, description: g.description ?? '', url: `${c.base}/${c.world.org}/_apis/graph/groups/${groupDescriptor(g.id)}`,
  };
}

export function projectJson(c: Ctx, p: WorldProject): Json {
  return {
    id: p.id,
    name: p.name,
    description: p.description ?? undefined,
    url: `${api(c)}/projects/${p.id}`,
    state: 'wellFormed',
    revision: 1,
    visibility: 'private',
    lastUpdateTime: c.world.now,
  };
}

export function repoJson(c: Ctx, r: WorldRepo): Json {
  return {
    id: r.id,
    name: r.name,
    url: `${api(c, r.project)}/git/repositories/${r.id}`,
    project: projectJson(c, r.project),
    defaultBranch: r.defaultBranch,
    size: 0,
    remoteUrl: `${c.base}/${c.world.org}/${encodeURIComponent(r.project.name)}/_git/${r.name}`,
    sshUrl: `ssh://git@${new URL(c.base).host}/${c.world.org}/${encodeURIComponent(r.project.name)}/_git/${r.name}`,
    webUrl: `${c.base}/${c.world.org}/${encodeURIComponent(r.project.name)}/_git/${r.name}`,
    isDisabled: false,
    isInMaintenance: false,
  };
}

export function teamJson(c: Ctx, p: WorldProject, t: WorldTeam): Json {
  return {
    id: t.id,
    name: t.name,
    url: `${api(c)}/projects/${p.id}/teams/${t.id}`,
    description: t.description ?? '',
    identityUrl: `${c.base}/${c.world.org}/_apis/Identities/${t.id}`,
    projectName: p.name,
    projectId: p.id,
  };
}

export function teamMemberJson(c: Ctx, key: string): Json {
  return { identity: identityRef(c, key), isTeamAdmin: false };
}

export function reviewerJson(c: Ctx, p: WorldProject, pr: WorldPr, r: WorldReviewer, repo: WorldRepo): Json {
  const base = r.isContainer
    ? {
        displayName: `[${p.name}]\\${r.identity}`,
        url: `${c.base}/${c.world.org}/_apis/Identities/${r.id}`,
        _links: { avatar: { href: `${c.base}/${c.world.org}/_apis/GraphProfile/MemberAvatars/${descriptor(r.id)}` } },
        id: r.id,
        uniqueName: `vstfs:///Classification/TeamProject/${p.id}\\${r.identity}`,
        imageUrl: `${c.base}/${c.world.org}/_api/_common/identityImage?id=${r.id}`,
        isContainer: true,
      }
    : { ...identityRef(c, r.identity), isContainer: false };
  return {
    reviewerUrl: `${api(c, p)}/git/repositories/${repo.id}/pullRequests/${pr.id}/reviewers/${r.id}`,
    vote: r.vote,
    hasDeclined: r.hasDeclined,
    isRequired: r.isRequired,
    isFlagged: r.isFlagged,
    ...base,
  };
}

const commit = (c: Ctx, repo: WorldRepo, id: string): Json => ({ commitId: id, url: `${api(c, repo.project)}/git/repositories/${repo.id}/commits/${id}` });

export function prJson(c: Ctx, repo: WorldRepo, pr: WorldPr): Json {
  const p = repo.project;
  const last = pr.iterations.at(-1);
  const url = `${api(c, p)}/git/repositories/${repo.id}/pullRequests/${pr.id}`;
  return {
    repository: repoJson(c, repo),
    pullRequestId: pr.id,
    codeReviewId: pr.id,
    status: pr.status,
    createdBy: identityRef(c, pr.createdBy),
    creationDate: pr.creationDate,
    ...(pr.closedDate === null ? {} : { closedDate: pr.closedDate }),
    ...(pr.closedBy === null ? {} : { closedBy: identityRef(c, pr.closedBy) }),
    ...(pr.mergeFailure === null ? {} : { mergeFailureType: pr.mergeFailure.type, mergeFailureMessage: pr.mergeFailure.message }),
    title: pr.title,
    ...(pr.description === null ? {} : { description: pr.description }),
    sourceRefName: pr.sourceRefName,
    targetRefName: pr.targetRefName,
    mergeStatus: pr.mergeStatus,
    isDraft: pr.isDraft,
    mergeId: pr.mergeId,
    lastMergeSourceCommit: commit(c, repo, last?.sourceCommit ?? ''),
    lastMergeTargetCommit: commit(c, repo, last?.targetCommit ?? ''),
    ...(pr.mergeStatus === 'succeeded' ? { lastMergeCommit: commit(c, repo, pr.mergeCommit) } : {}),
    reviewers: pr.reviewers.map((r) => reviewerJson(c, p, pr, r, repo)),
    labels: pr.labels.map((name) => ({ id: guid(`label:${name}`), name, active: true })),
    url,
    supportsIterations: true,
    artifactId: artifactId(p, pr),
    _links: {
      self: { href: url },
      repository: { href: `${api(c, p)}/git/repositories/${repo.id}` },
      workItems: { href: `${url}/workitems` },
      iterations: { href: `${url}/iterations` },
      threads: { href: `${url}/threads` },
    },
  };
}

export const artifactId = (p: WorldProject, pr: WorldPr): string => `vstfs:///CodeReview/CodeReviewId/${p.id}/${pr.id}`;

export function iterationJson(c: Ctx, repo: WorldRepo, pr: WorldPr, it: WorldIteration): Json {
  return {
    id: it.id,
    description: it.description,
    author: identityRef(c, pr.createdBy),
    createdDate: it.createdDate,
    updatedDate: it.createdDate,
    sourceRefCommit: { commitId: it.sourceCommit },
    targetRefCommit: { commitId: it.targetCommit },
    commonRefCommit: { commitId: it.targetCommit },
    hasMoreCommits: false,
    reason: it.reason,
    _links: { self: { href: `${api(c, repo.project)}/git/repositories/${repo.id}/pullRequests/${pr.id}/iterations/${it.id}` } },
  };
}

/** The comment of a commit in a list is cut at this many characters, and the commit says so, as Azure DevOps does. */
export const COMMIT_COMMENT_LIMIT = 255;

export function commitJson(c: Ctx, repo: WorldRepo, pr: WorldPr, message: string, i: number): Json {
  const commitId = guid(`commit:${repo.id}:${pr.id}:${i}`).replaceAll('-', '').padEnd(40, '0');
  const cut = message.length > COMMIT_COMMENT_LIMIT;
  const who = { name: pr.createdBy, email: `${pr.createdBy}@example.test`, date: pr.creationDate };
  return {
    commitId,
    author: who,
    committer: who,
    comment: cut ? message.slice(0, COMMIT_COMMENT_LIMIT) : message,
    ...(cut ? { commentTruncated: true } : {}),
    url: `${api(c, repo.project)}/git/repositories/${repo.id}/commits/${commitId}`,
  };
}

export function changeJson(it: WorldIteration['changes'][number]): Json {
  return {
    changeTrackingId: it.changeId,
    changeId: it.changeId,
    item: { objectId: it.objectId, ...(it.originalObjectId === null ? {} : { originalObjectId: it.originalObjectId }), path: it.path },
    changeType: it.changeType,
    ...(it.originalPath === null ? {} : { originalPath: it.originalPath }),
  };
}

export function commentJson(c: Ctx, repo: WorldRepo, pr: WorldPr, t: WorldThread, cm: WorldComment): Json {
  return {
    id: cm.id,
    parentCommentId: cm.parentCommentId,
    author: identityRef(c, cm.author),
    content: cm.content,
    publishedDate: cm.publishedDate,
    lastUpdatedDate: cm.publishedDate,
    lastContentUpdatedDate: cm.publishedDate,
    commentType: cm.commentType,
    usersLiked: [],
    _links: { self: { href: `${api(c, repo.project)}/git/repositories/${repo.id}/pullRequests/${pr.id}/threads/${t.id}/comments/${cm.id}` } },
  };
}

export function threadJson(c: Ctx, repo: WorldRepo, pr: WorldPr, t: WorldThread): Json {
  const dates = t.comments.map((x) => x.publishedDate).sort();
  const at = t.line === null ? null : { line: t.line, offset: 1 };
  return {
    pullRequestThreadContext: t.filePath === null ? null : { iterationContext: { firstComparingIteration: t.iteration ?? pr.iterations.at(-1)?.id ?? 1, secondComparingIteration: t.iteration ?? pr.iterations.at(-1)?.id ?? 1 }, changeTrackingId: 1, trackingCriteria: null },
    id: t.id,
    publishedDate: t.comments[0]?.publishedDate,
    lastUpdatedDate: dates.at(-1),
    comments: t.comments.map((x) => commentJson(c, repo, pr, t, x)),
    status: t.status,
    threadContext: t.filePath === null ? null : { filePath: t.filePath, rightFileStart: at, rightFileEnd: at, leftFileStart: null, leftFileEnd: null },
    properties: Object.fromEntries(Object.entries(t.properties).map(([k, v]) => [k, { $type: 'System.String', $value: v }])),
    identities: null,
    isDeleted: false,
    _links: { self: { href: `${api(c, repo.project)}/git/repositories/${repo.id}/pullRequests/${pr.id}/threads/${t.id}` } },
  };
}

export function policyConfigJson(c: Ctx, p: WorldProject, pol: WorldPolicy): Json {
  const t = POLICY_TYPES[pol.type];
  const repo = pol.repo === null ? undefined : p.repos.find((r) => r.name === pol.repo);
  return {
    isEnabled: pol.isEnabled,
    isBlocking: pol.isBlocking,
    isDeleted: false,
    settings: {
      ...policySettings(c.world, p, pol),
      scope: [{ repositoryId: repo?.id ?? null, refName: pol.refName, matchKind: 'Exact' }],
    },
    isEnterpriseManaged: false,
    revision: 1,
    createdBy: identityRef(c, c.world.identities.keys().next().value ?? ''),
    createdDate: c.world.now,
    id: pol.id,
    url: `${api(c, p)}/policy/configurations/${pol.id}`,
    type: { id: t.id, url: `${api(c, p)}/policy/types/${t.id}`, displayName: t.displayName },
  };
}

export function evaluationJson(c: Ctx, repo: WorldRepo, pr: WorldPr, pol: WorldPolicy): Json {
  const p = repo.project;
  const { status, buildId } = evaluate(pr, pol);
  const done = status === 'approved' || status === 'rejected' || status === 'notApplicable';
  return {
    evaluationId: guid(`evaluation:${pr.id}:${pol.id}`),
    startedDate: pr.creationDate,
    completedDate: done ? (pr.iterations.at(-1)?.createdDate ?? pr.creationDate) : null,
    status,
    configuration: policyConfigJson(c, p, pol),
    context: buildId === null ? null : { buildId, buildDefinitionId: 1, buildOutputPreservationEnabled: false, isExpired: false },
    artifactId: artifactId(p, pr),
  };
}

export const applicablePolicies = (p: WorldProject, repo: WorldRepo, pr: WorldPr): WorldPolicy[] => p.policies.filter((x) => guards(x, repo, pr));

/** A work item as the batch read returns it: the fields asked for, tags as one `; `-separated string. */
export function workItemJson(c: Ctx, w: WorldWorkItem, fields: readonly string[] | undefined): Json {
  const all: Record<string, unknown> = {
    'System.Id': w.id,
    'System.Title': w.title,
    'System.State': w.state,
    'System.WorkItemType': w.type,
    ...(w.priority === null ? {} : { 'Microsoft.VSTS.Common.Priority': w.priority }),
    ...(w.tags.length === 0 ? {} : { 'System.Tags': w.tags.join('; ') }),
  };
  const picked = fields === undefined ? all : Object.fromEntries(Object.entries(all).filter(([k]) => fields.includes(k)));
  return { id: w.id, rev: 1, fields: picked, url: `${c.base}/${c.world.org}/_apis/wit/workItems/${w.id}` };
}
