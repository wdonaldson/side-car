import { createHash } from 'node:crypto';
import { parseScenario, type Scenario, type ScenarioPr } from './scenario.js';

/** The scenario with defaults filled in and ids derived, ready to be served. Writes change it in place. */

export interface WorldUser { login: string; id: number; name: string | null; type: 'User' | 'Bot'; email: string | null; emailPublic: boolean }
export interface WorldTeam { slug: string; id: number; name: string; description: string | null; members: string[] }
export interface WorldOrg { login: string; id: number; name: string | null; teams: WorldTeam[] }
export interface WorldToken { value: string; login: string; scopes: string[]; expiresAt: number | null }

export interface WorldPr {
  id: number;
  number: number;
  title: string;
  body: string | null;
  author: string;
  state: 'open' | 'closed';
  merged: boolean;
  draft: boolean;
  headRef: string;
  baseRef: string;
  headSha: string;
  baseSha: string;
  createdAt: string;
  updatedAt: string;
  closedAt: string | null;
  labels: string[];
  requestedReviewers: string[];
  assignees: string[];
  /** One message per commit, oldest first. */
  commitMessages: string[];
  requestedTeams: string[];
  mergeable: boolean | null;
  /** Behind its base branch (scenario `behind`). */
  behind: boolean;
  autoMerge: boolean;
  /** Set when the PR is merged. */
  mergeCommitSha: string | null;
  mergedBy: string | null;
  commits: number;
  files: (Required<Pick<NonNullable<ScenarioPr['files']>[number], 'filename' | 'additions' | 'deletions'>> & {
    status: string;
    patch?: string;
    previousFilename?: string;
    sha: string;
  })[];
  reviews: { id: number; user: string; state: string; body: string; submittedAt: string; commitSha: string | null }[];
  reviewComments: { id: number; reviewId?: number; user: string; body: string; path: string; line: number; createdAt: string; replyTo?: number; resolved: boolean; resolvedBy?: string; outdated: boolean }[];
  issueComments: { id: number; user: string; body: string; createdAt: string }[];
  checks: { id: number; name: string; status: string; conclusion: string | null; startedAt: string | null; completedAt: string | null; app: string }[];
  statuses: { id: number; context: string; state: string; targetUrl: string | null; createdAt: string }[];
  linkedIssues: { number: number; title: string; state: 'open' | 'closed'; labels: string[]; repo: string }[];
  forcePushes: { sha: string; at: string }[];
  /** Content at the head commit that differs from the repo's files. */
  headFiles: Map<string, string>;
}

export interface WorldRequirements { requiredChecks: string[]; requiredApprovals: number; threadResolution: boolean; codeOwnerReview: boolean; dismissStale: boolean; upToDate: boolean }

export interface WorldRepo {
  id: number;
  /** The owner's login: an organisation, or a user for a repo in their own namespace. */
  org: string;
  collaborators: string[];
  name: string;
  fullName: string;
  description: string | null;
  language: string | null;
  private: boolean;
  defaultBranch: string;
  files: Map<string, string>;
  prs: WorldPr[];
  protection: (WorldRequirements & { branch: string }) | null;
  rulesets: (WorldRequirements & { name: string; branch: string })[];
  protectionHidden: boolean;
}

export interface World {
  name: string;
  now: string;
  tokens: Map<string, WorldToken>;
  users: Map<string, WorldUser>;
  orgs: Map<string, WorldOrg>;
  repos: WorldRepo[];
  repo(org: string, name: string): WorldRepo | undefined;
  /** A fresh id for a review, comment or check the mock creates. */
  nextId(): number;
  /** The PR whose head is this commit sha or branch name. */
  prForRef(repo: WorldRepo, ref: string): WorldPr | undefined;
}

const requirements = (r: { requiredChecks?: string[]; requiredApprovals?: number; threadResolution?: boolean; codeOwnerReview?: boolean; dismissStale?: boolean; upToDate?: boolean }): WorldRequirements => ({
  requiredChecks: [...(r.requiredChecks ?? [])],
  requiredApprovals: r.requiredApprovals ?? 0,
  threadResolution: r.threadResolution ?? false,
  codeOwnerReview: r.codeOwnerReview ?? false,
  dismissStale: r.dismissStale ?? false,
  upToDate: r.upToDate ?? false,
});

const sha1 = (text: string): string => createHash('sha1').update(text).digest('hex');

/** Where PR shas come from when real git repos back the mock: the tip of each branch, per `org/name`. */
export interface BranchSource {
  branches(fullName: string): ReadonlyMap<string, string>;
}

export function buildWorld(input: Scenario | unknown, git?: BranchSource): World {
  const s = parseScenario(input);
  let nextId = 90_000_000; // ids for reviews and comments the scenario did not number

  const users = new Map<string, WorldUser>(
    s.users.map((u, i) => [u.login, { login: u.login, id: 1000 + i, name: u.name ?? null, type: u.type ?? (u.login.endsWith('[bot]') ? 'Bot' : 'User'), email: u.email ?? null, emailPublic: u.emailPublic ?? false }]),
  );
  const orgs = new Map<string, WorldOrg>(
    s.orgs.map((o, i) => [
      o.login,
      {
        login: o.login,
        id: 2000 + i,
        name: o.name ?? null,
        teams: o.teams.map((t, j) => ({ slug: t.slug, id: 4000 + i * 100 + j, name: t.name, description: t.description ?? null, members: [...t.members] })),
      },
    ]),
  );
  const tokens = new Map<string, WorldToken>(s.tokens.map((t) => [t.value, { value: t.value, login: t.login, scopes: t.scopes ?? ['repo'], expiresAt: t.expiresAt === undefined ? null : Date.parse(t.expiresAt) }]));

  const repos: WorldRepo[] = s.repos.map((r, ri) => {
    const fullName = `${r.org}/${r.name}`;
    const defaultBranch = r.defaultBranch ?? 'main';
    const tips = git?.branches(fullName);
    const prs: WorldPr[] = (r.prs ?? []).map((p) => {
      const baseRef = p.baseRef ?? defaultBranch;
      const parent = (r.prs ?? []).find((q) => q.headRef === baseRef);
      const headShaOf = (q: ScenarioPr): string => tips?.get(q.headRef) ?? q.headSha ?? sha1(`${fullName}:${q.headRef}:${q.number}:head`);
      return {
        id: 100_000_000 + (3000 + ri) * 1000 + p.number,
        number: p.number,
        title: p.title,
        body: p.body ?? null,
        author: p.author,
        state: p.state ?? 'open',
        merged: p.merged ?? false,
        draft: p.draft ?? false,
        headRef: p.headRef,
        baseRef,
        headSha: headShaOf(p),
        baseSha: tips?.get(baseRef) ?? p.baseSha ?? (parent ? headShaOf(parent) : sha1(`${fullName}:${baseRef}:base`)),
        createdAt: p.createdAt,
        updatedAt: p.updatedAt,
        closedAt: p.closedAt ?? ((p.state ?? 'open') === 'closed' ? p.updatedAt : null),
        labels: p.labels ?? [],
        requestedReviewers: p.requestedReviewers ?? [],
        assignees: p.assignees ?? [],
        commitMessages: p.commitMessages ?? Array.from({ length: p.commits ?? Math.max(1, (p.files ?? []).length) }, (_, i) => `Change ${p.number}, part ${i + 1}`),
        requestedTeams: p.requestedTeams ?? [],
        mergeable: p.mergeable === undefined ? true : p.mergeable,
        behind: p.behind ?? false,
        autoMerge: p.autoMerge ?? false,
        mergeCommitSha: p.merged ? sha1(`${fullName}:${p.number}:merge`) : null,
        mergedBy: null,
        commits: p.commits ?? Math.max(1, (p.files ?? []).length),
        files: (p.files ?? []).map((f) => ({
          filename: f.filename,
          additions: f.additions,
          deletions: f.deletions,
          status: f.status ?? 'modified',
          ...(f.patch === undefined ? {} : { patch: f.patch }),
          ...(f.previousFilename === undefined ? {} : { previousFilename: f.previousFilename }),
          sha: sha1(`${fullName}:${p.number}:${f.filename}`),
        })),
        reviews: (p.reviews ?? []).map((v) => ({ id: v.id ?? nextId++, user: v.user, state: v.state, body: v.body ?? '', submittedAt: v.submittedAt, commitSha: v.commitSha ?? null })),
        reviewComments: (p.reviewComments ?? []).map((c) => ({
          id: c.id,
          ...(c.reviewId === undefined ? {} : { reviewId: c.reviewId }),
          user: c.user,
          body: c.body,
          path: c.path,
          line: c.line,
          createdAt: c.createdAt,
          ...(c.replyTo === undefined ? {} : { replyTo: c.replyTo }),
          resolved: c.resolved ?? false,
          outdated: c.outdated ?? false,
        })),
        issueComments: (p.issueComments ?? []).map((c) => ({ id: c.id ?? nextId++, user: c.user, body: c.body, createdAt: c.createdAt })),
        checks: (p.checks ?? []).flatMap((c) =>
          Array.from({ length: c.repeat ?? 1 }, (_, i) => ({
            id: nextId++,
            name: c.repeat === undefined ? c.name : c.name.replace('{n}', String(i + 1).padStart(3, '0')),
            status: c.status,
            conclusion: c.conclusion ?? null,
            startedAt: c.startedAt ?? null,
            completedAt: c.completedAt ?? null,
            app: c.app ?? 'github-actions',
          })),
        ),
        statuses: (p.statuses ?? []).map((c) => ({ id: nextId++, context: c.context, state: c.state, targetUrl: c.targetUrl ?? null, createdAt: c.createdAt })),
        linkedIssues: (p.linkedIssues ?? []).map((i) => ({ number: i.number, title: i.title, state: i.state ?? 'open', labels: i.labels ?? [], repo: i.repo ?? fullName })),
        forcePushes: (p.forcePushes ?? []).map((f) => ({ sha: f.sha, at: f.at })),
        headFiles: new Map(Object.entries(p.headFiles ?? {})),
      };
    });
    return {
      id: 3000 + ri,
      org: r.org,
      collaborators: [...(r.collaborators ?? [])],
      name: r.name,
      fullName,
      description: r.description ?? null,
      language: r.language ?? null,
      private: r.private ?? true,
      defaultBranch,
      files: new Map(Object.entries(r.files ?? {})),
      prs,
      protection: r.branchProtection === undefined ? null : { branch: r.branchProtection.branch ?? defaultBranch, ...requirements(r.branchProtection) },
      rulesets: (r.rulesets ?? []).map((x) => ({ name: x.name, branch: x.branch ?? defaultBranch, ...requirements(x) })),
      protectionHidden: r.protectionHidden ?? false,
    };
  });

  return {
    name: s.name,
    now: s.now,
    tokens,
    users,
    orgs,
    repos,
    nextId: () => nextId++,
    repo: (org, name) => repos.find((r) => r.org === org && r.name === name),
    prForRef: (repo, ref) => repo.prs.find((p) => p.headSha === ref || p.headRef === ref),
  };
}
