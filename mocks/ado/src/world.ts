import { createHash } from 'node:crypto';
import { parseAdoScenario, type AdoPolicy, type AdoScenario, type PolicyType } from './scenario.js';

/** The scenario with defaults filled in and ids derived, ready to be served. Writes change it in place. */

const sha1 = (text: string): string => createHash('sha1').update(text).digest('hex');
/** A stable GUID from a seed, so ids are the same on every run. */
export const guid = (seed: string): string => {
  const h = sha1(seed);
  return `${h.slice(0, 8)}-${h.slice(8, 12)}-4${h.slice(13, 16)}-a${h.slice(17, 20)}-${h.slice(20, 32)}`;
};

export interface WorldIdentity { key: string; id: string; displayName: string; uniqueName: string; service: boolean }
export interface WorldToken { value: string; identity: string; expiresAt: number | null; noGraph: boolean; bearerOnly: boolean }
export interface WorldTeam { id: string; name: string; description: string | null; members: string[]; /** Ids of the teams and groups of the project that are members of this one. */ memberGroupIds: string[] }
export type Vote = 10 | 5 | 0 | -5 | -10;

export interface WorldReviewer {
  /** Identity key, or the team name for a group reviewer. */
  identity: string;
  id: string;
  isContainer: boolean;
  vote: Vote;
  isRequired: boolean;
  hasDeclined: boolean;
  isFlagged: boolean;
}

export interface WorldComment { id: number; parentCommentId: number; author: string; content: string; publishedDate: string; commentType: string }
export interface WorldStatus { name: string; genre: string; state: string; createdDate: string }
export interface WorldThread { id: number; status: string; filePath: string | null; line: number | null; iteration: number | null; comments: WorldComment[]; properties: Record<string, string> }
export interface WorldWorkItem { id: number; title: string; state: string; type: string; priority: number | null; tags: string[] }
export interface WorldChange { changeId: number; changeType: string; path: string; originalPath: string | null; objectId: string; originalObjectId: string | null }
export interface WorldIteration {
  id: number; createdDate: string; reason: string; description: string;
  sourceCommit: string; targetCommit: string; changes: WorldChange[];
}
export interface WorldEvaluation { policyId: number; status: string; buildId: number | null }

export interface WorldPr {
  id: number;
  title: string;
  description: string | null;
  createdBy: string;
  status: 'active' | 'abandoned' | 'completed';
  isDraft: boolean;
  sourceRefName: string;
  targetRefName: string;
  creationDate: string;
  closedDate: string | null;
  mergeStatus: string;
  labels: string[];
  reviewers: WorldReviewer[];
  iterations: WorldIteration[];
  /** One full message per commit, oldest first. */
  commitMessages: string[];
  threads: WorldThread[];
  statuses: WorldStatus[];
  workItems: number[];
  scriptedEvaluations: WorldEvaluation[];
  mergeId: string;
  mergeCommit: string;
  closedBy: string | null;
  /** Why the last attempt to complete failed; shown on the PR until the next attempt. */
  mergeFailure: { type: string; message: string } | null;
  /** Content at the source commit that differs from the repo's files. */
  headFiles: Map<string, string>;
}

export interface WorldRepo {
  id: string;
  name: string;
  defaultBranch: string;
  files: Map<string, string>;
  prs: WorldPr[];
  project: WorldProject;
}

export interface WorldPolicy {
  id: number;
  type: PolicyType;
  repo: string | null;
  refName: string;
  isBlocking: boolean;
  isEnabled: boolean;
  spec: AdoPolicy;
}

export interface WorldProject {
  id: string;
  name: string;
  description: string | null;
  teams: WorldTeam[];
  groups: WorldTeam[];
  policies: WorldPolicy[];
  repos: WorldRepo[];
  workItems: WorldWorkItem[];
}

export interface World {
  name: string;
  now: string;
  org: string;
  orgId: string;
  identities: Map<string, WorldIdentity>;
  tokens: Map<string, WorldToken>;
  projects: WorldProject[];
  identityById(id: string): WorldIdentity | undefined;
  project(nameOrId: string): WorldProject | undefined;
  repo(nameOrId: string, within?: WorldProject): WorldRepo | undefined;
  /** Every PR with where it lives. */
  allPrs(within?: WorldProject): { pr: WorldPr; repo: WorldRepo }[];
}

const refOf = (branch: string): string => (branch.startsWith('refs/') ? branch : `refs/heads/${branch}`);

/** Where PR commits come from when real git repos back the mock: the tip of each branch, per `project/repo`. */
export interface BranchSource {
  branches(repoKey: string): ReadonlyMap<string, string>;
}

export function buildWorld(input: unknown, git?: BranchSource): World {
  const s: AdoScenario = parseAdoScenario(input);
  const a = s.ado;
  const identities = new Map<string, WorldIdentity>(
    a.identities.map((i) => [i.key, { key: i.key, id: guid(`identity:${i.key}`), displayName: i.displayName, uniqueName: i.uniqueName, service: i.type === 'service' }]),
  );
  const tokens = new Map<string, WorldToken>(
    a.tokens.map((t) => [t.value, { value: t.value, identity: t.identity, expiresAt: t.expiresAt === undefined ? null : Date.parse(t.expiresAt), noGraph: t.noGraph === true, bearerOnly: t.bearerOnly === true }]),
  );

  const projects: WorldProject[] = a.projects.map((p) => {
    const projectId = guid(`project:${p.name}`);
    const teams: WorldTeam[] = p.teams.map((t) => ({ id: guid(`team:${p.name}/${t.name}`), name: t.name, description: t.description ?? null, members: [...t.members], memberGroupIds: [] }));
    const groups: WorldTeam[] = (p.groups ?? []).map((t) => ({ id: guid(`group:${p.name}/${t.name}`), name: t.name, description: t.description ?? null, members: [...t.members], memberGroupIds: [] }));
    const project: WorldProject = { id: projectId, name: p.name, description: p.description ?? null, teams, groups, policies: [], repos: [],
      workItems: (p.workItems ?? []).map((w) => ({ id: w.id, title: w.title, state: w.state, type: w.type ?? 'Task', priority: w.priority ?? null, tags: w.tags ?? [] })) };

    const containers = new Map([...teams, ...groups].map((t) => [t.name, t]));
    for (const t of [...p.teams, ...(p.groups ?? [])]) {
      const own = containers.get(t.name);
      if (own !== undefined) own.memberGroupIds = (t.memberGroups ?? []).flatMap((n) => containers.get(n)?.id ?? []);
    }

    project.policies = p.policies.map((x) => ({
      id: x.id, type: x.type, repo: x.repo ?? null, refName: refOf(x.branch ?? 'main'),
      isBlocking: x.isBlocking ?? true, isEnabled: x.isEnabled ?? true, spec: x,
    }));

    const headOf = (repo: string, branch: string, prId: number, iteration: number): string => sha1(`${repo}:${branch}:${prId}:${iteration}`);

    project.repos = p.repos.map((r) => {
      const repoId = guid(`repo:${p.name}/${r.name}`);
      const defaultBranch = refOf(r.defaultBranch ?? 'main');
      const tips = git?.branches(`${p.name}/${r.name}`);
      const tip = (ref: string): string | undefined => tips?.get(ref.replace(/^refs\/heads\//, ''));
      const repo: WorldRepo = { id: repoId, name: r.name, defaultBranch, files: new Map(Object.entries(r.files ?? {})), prs: [], project };
      repo.prs = (r.prs ?? []).map((pr): WorldPr => {
        const target = refOf(pr.targetBranch ?? defaultBranch);
        const stackedOn = (r.prs ?? []).find((q) => refOf(q.sourceBranch) === target);
        const targetCommit = tip(target) ?? (stackedOn ? headOf(r.name, stackedOn.sourceBranch, stackedOn.id, 1) : sha1(`${r.name}:${target}:base`));
        const rawIterations = pr.iterations && pr.iterations.length > 0 ? pr.iterations : [{ createdDate: pr.creationDate }];
        const iterations: WorldIteration[] = rawIterations.map((it, idx) => ({
          id: idx + 1,
          createdDate: it.createdDate,
          reason: it.reason ?? (idx === 0 ? 'create' : 'push'),
          description: it.description ?? '',
          sourceCommit: idx === rawIterations.length - 1 ? (tip(pr.sourceBranch) ?? headOf(r.name, pr.sourceBranch, pr.id, idx + 1)) : headOf(r.name, pr.sourceBranch, pr.id, idx + 1),
          targetCommit,
          changes: (('changes' in it ? it.changes : undefined) ?? []).map((c, ci) => ({
            changeId: ci + 1,
            changeType: c.changeType ?? 'edit',
            path: c.path,
            originalPath: c.originalPath ?? null,
            objectId: sha1(`${r.name}:${pr.id}:${idx + 1}:${c.path}`),
            originalObjectId: (c.changeType ?? 'edit') === 'add' ? null : sha1(`${r.name}:${target}:${c.path}`),
          })),
        }));
        const reviewers: WorldReviewer[] = (pr.reviewers ?? []).map((v) => {
          const person = identities.get(v.identity);
          const team = teams.find((t) => t.name === v.identity);
          return {
            identity: v.identity,
            id: person ? person.id : (team?.id ?? ''),
            isContainer: person === undefined,
            vote: (v.vote ?? 0) as Vote,
            isRequired: v.isRequired ?? false,
            hasDeclined: v.hasDeclined ?? false,
            isFlagged: v.isFlagged ?? false,
          };
        });
        return {
          id: pr.id,
          title: pr.title,
          description: pr.description ?? null,
          createdBy: pr.createdBy,
          status: pr.status ?? 'active',
          isDraft: pr.isDraft ?? false,
          sourceRefName: refOf(pr.sourceBranch),
          targetRefName: target,
          creationDate: pr.creationDate,
          closedDate: pr.closedDate ?? null,
          mergeStatus: pr.mergeStatus ?? 'notSet',
          labels: pr.labels ?? [],
          reviewers,
          iterations,
          commitMessages: pr.commitMessages ?? iterations.map((_, i) => `Change ${pr.id}, part ${i + 1}`),
          threads: (pr.threads ?? []).map((t) => ({
            id: t.id,
            status: t.status ?? 'active',
            filePath: t.filePath ?? null,
            line: t.line ?? null,
            iteration: t.iteration ?? null,
            properties: { ...(t.properties ?? {}) },
            comments: t.comments.map((c) => ({
              id: c.id, parentCommentId: c.parentCommentId ?? 0, author: c.author, content: c.content,
              publishedDate: c.publishedDate, commentType: c.commentType ?? 'text',
            })),
          })),
          statuses: (pr.statuses ?? []).map((x) => ({ name: x.name, genre: x.genre ?? 'external', state: x.state, createdDate: x.createdDate ?? pr.creationDate })),
          workItems: pr.workItems ?? [],
          scriptedEvaluations: (pr.policyEvaluations ?? []).map((e) => ({ policyId: e.policyId, status: e.status, buildId: e.buildId ?? null })),
          mergeId: guid(`merge:${pr.id}`),
          mergeCommit: sha1(`${r.name}:${pr.id}:merge`),
          closedBy: null,
          mergeFailure: null,
          headFiles: new Map(Object.entries(pr.headFiles ?? {})),
        };
      });
      return repo;
    });
    return project;
  });

  const byId = new Map([...identities.values()].map((i) => [i.id, i]));
  return {
    name: s.name,
    now: s.now,
    org: a.org,
    orgId: guid(`org:${a.org}`),
    identities,
    tokens,
    projects,
    identityById: (id) => byId.get(id),
    project: (key) => projects.find((p) => p.id === key || p.name.toLowerCase() === key.toLowerCase()),
    repo: (key, within) => (within ? [within] : projects).flatMap((p) => p.repos).find((r) => r.id === key || r.name.toLowerCase() === key.toLowerCase()),
    allPrs: (within) => (within ? [within] : projects).flatMap((p) => p.repos).flatMap((repo) => repo.prs.map((pr) => ({ pr, repo }))),
  };
}
