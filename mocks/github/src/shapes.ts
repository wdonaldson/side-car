import { createHash } from 'node:crypto';
import type { World, WorldOrg, WorldPr, WorldRepo, WorldTeam, WorldUser } from './world.js';

/** GitHub-shaped JSON for the world's objects. `Ctx` carries the URL bases of the request. */

export interface Ctx {
  /** `http://host` or `http://host/api/v3`. */
  api: string;
  /** `http://host`. */
  web: string;
  world: World;
}

type Json = Record<string, unknown>;

export function userJson(ctx: Ctx, login: string): Json {
  const u: WorldUser | undefined = ctx.world.users.get(login);
  return {
    login,
    id: u?.id ?? 0,
    node_id: `U_${u?.id ?? 0}`,
    avatar_url: `${ctx.web}/avatars/${login}`,
    url: `${ctx.api}/users/${login}`,
    html_url: `${ctx.web}/${login}`,
    type: u?.type ?? 'User',
    site_admin: false,
  };
}

export const authedUserJson = (ctx: Ctx, login: string): Json => ({
  ...userJson(ctx, login),
  name: ctx.world.users.get(login)?.name ?? null,
  email: ctx.world.users.get(login)?.emailPublic === true ? (ctx.world.users.get(login)?.email ?? null) : null,
});

export function orgJson(ctx: Ctx, org: WorldOrg): Json {
  return {
    login: org.login,
    id: org.id,
    node_id: `O_${org.id}`,
    url: `${ctx.api}/orgs/${org.login}`,
    html_url: `${ctx.web}/${org.login}`,
    description: org.name,
    type: 'Organization',
  };
}

export function teamJson(ctx: Ctx, org: WorldOrg, team: WorldTeam): Json {
  return {
    id: team.id,
    node_id: `T_${team.id}`,
    name: team.name,
    slug: team.slug,
    description: team.description,
    privacy: 'closed',
    permission: 'pull',
    url: `${ctx.api}/orgs/${org.login}/teams/${team.slug}`,
    html_url: `${ctx.web}/orgs/${org.login}/teams/${team.slug}`,
    members_url: `${ctx.api}/orgs/${org.login}/teams/${team.slug}/members{/member}`,
    parent: null,
  };
}

/** A repo's owner: an organisation, or a user for a repo in their own namespace. */
function ownerJson(ctx: Ctx, login: string): Json {
  const org = ctx.world.orgs.get(login);
  if (org) return { login, id: org.id, node_id: `O_${org.id}`, type: 'Organization', url: `${ctx.api}/users/${login}` };
  const user = ctx.world.users.get(login);
  return { login, id: user?.id ?? 0, node_id: `U_${user?.id ?? 0}`, type: 'User', url: `${ctx.api}/users/${login}` };
}

export function repoJson(ctx: Ctx, repo: WorldRepo): Json {
  return {
    id: repo.id,
    node_id: `R_${repo.id}`,
    name: repo.name,
    full_name: repo.fullName,
    private: repo.private,
    owner: ownerJson(ctx, repo.org),
    html_url: `${ctx.web}/${repo.fullName}`,
    description: repo.description,
    url: `${ctx.api}/repos/${repo.fullName}`,
    language: repo.language,
    default_branch: repo.defaultBranch,
    clone_url: `${ctx.web}/${repo.fullName}.git`,
    git_url: `git://${new URL(ctx.web).host}/${repo.fullName}.git`,
    ssh_url: `ssh://git@${new URL(ctx.web).host}/${repo.fullName}.git`,
    archived: false,
    disabled: false,
    fork: false,
  };
}

const mergedAt = (pr: WorldPr): string | null => (pr.merged ? (pr.closedAt ?? pr.updatedAt) : null);

function mergeableState(pr: WorldPr): string {
  if (pr.draft) return 'draft';
  if (pr.mergeable === null) return 'unknown';
  return pr.mergeable ? 'clean' : 'dirty';
}

export function prJson(ctx: Ctx, repo: WorldRepo, pr: WorldPr, detail: boolean): Json {
  const url = `${ctx.api}/repos/${repo.fullName}/pulls/${pr.number}`;
  const org = ctx.world.orgs.get(repo.org);
  const base: Json = {
    url,
    id: pr.id,
    node_id: `PR_${pr.id}`,
    html_url: `${ctx.web}/${repo.fullName}/pull/${pr.number}`,
    number: pr.number,
    state: pr.state,
    locked: false,
    title: pr.title,
    user: userJson(ctx, pr.author),
    body: pr.body,
    labels: pr.labels.map((name, i) => ({ id: pr.id * 10 + i, name, color: 'ededed', default: false })),
    created_at: pr.createdAt,
    updated_at: pr.updatedAt,
    closed_at: pr.closedAt,
    merged_at: mergedAt(pr),
    draft: pr.draft,
    requested_reviewers: pr.requestedReviewers.map((l) => userJson(ctx, l)),
    assignees: pr.assignees.map((l) => userJson(ctx, l)),
    assignee: pr.assignees[0] === undefined ? null : userJson(ctx, pr.assignees[0]),
    requested_teams: pr.requestedTeams.flatMap((slug) => {
      const t = org?.teams.find((x) => x.slug === slug);
      return org && t ? [teamJson(ctx, org, t)] : [];
    }),
    head: { label: `${repo.org}:${pr.headRef}`, ref: pr.headRef, sha: pr.headSha, user: userJson(ctx, pr.author), repo: repoJson(ctx, repo) },
    base: { label: `${repo.org}:${pr.baseRef}`, ref: pr.baseRef, sha: pr.baseSha, user: userJson(ctx, repo.org), repo: repoJson(ctx, repo) },
    author_association: 'MEMBER',
    _links: {
      self: { href: url },
      html: { href: `${ctx.web}/${repo.fullName}/pull/${pr.number}` },
      comments: { href: `${ctx.api}/repos/${repo.fullName}/issues/${pr.number}/comments` },
      review_comments: { href: `${url}/comments` },
    },
  };
  if (!detail) return base;
  return {
    ...base,
    merged: pr.merged,
    mergeable: pr.state === 'open' ? pr.mergeable : null,
    mergeable_state: pr.state === 'open' ? mergeableState(pr) : 'unknown',
    merge_commit_sha: pr.mergeCommitSha,
    merged_by: pr.mergedBy === null ? null : userJson(ctx, pr.mergedBy),
    comments: pr.issueComments.length,
    review_comments: pr.reviewComments.length,
    commits: pr.commits,
    additions: pr.files.reduce((n, f) => n + f.additions, 0),
    deletions: pr.files.reduce((n, f) => n + f.deletions, 0),
    changed_files: pr.files.length,
  };
}

export function fileJson(ctx: Ctx, repo: WorldRepo, pr: WorldPr, f: WorldPr['files'][number]): Json {
  return {
    sha: f.sha,
    filename: f.filename,
    status: f.status,
    additions: f.additions,
    deletions: f.deletions,
    changes: f.additions + f.deletions,
    blob_url: `${ctx.web}/${repo.fullName}/blob/${pr.headSha}/${f.filename}`,
    raw_url: `${ctx.web}/${repo.fullName}/raw/${pr.headSha}/${f.filename}`,
    contents_url: `${ctx.api}/repos/${repo.fullName}/contents/${f.filename}?ref=${pr.headSha}`,
    ...(f.patch === undefined ? {} : { patch: f.patch }),
    ...(f.previousFilename === undefined ? {} : { previous_filename: f.previousFilename }),
  };
}

export function commitJson(ctx: Ctx, repo: WorldRepo, pr: WorldPr, message: string, i: number): Json {
  const sha = createHash('sha1').update(`${repo.fullName}:${pr.number}:commit:${i}`).digest('hex');
  const date = pr.createdAt;
  return {
    sha,
    node_id: `C_${sha.slice(0, 12)}`,
    url: `${ctx.api}/repos/${repo.fullName}/commits/${sha}`,
    html_url: `${ctx.web}/${repo.fullName}/commit/${sha}`,
    commit: { message, author: { name: pr.author, email: `${pr.author}@users.noreply.example.test`, date }, committer: { name: pr.author, email: `${pr.author}@users.noreply.example.test`, date }, comment_count: 0 },
    author: userJson(ctx, pr.author),
    parents: [],
  };
}

export function reviewJson(ctx: Ctx, repo: WorldRepo, pr: WorldPr, r: WorldPr['reviews'][number]): Json {
  return {
    id: r.id,
    node_id: `PRR_${r.id}`,
    user: userJson(ctx, r.user),
    body: r.body,
    state: r.state,
    html_url: `${ctx.web}/${repo.fullName}/pull/${pr.number}#pullrequestreview-${r.id}`,
    pull_request_url: `${ctx.api}/repos/${repo.fullName}/pulls/${pr.number}`,
    submitted_at: r.submittedAt,
    commit_id: r.commitSha ?? pr.headSha,
    author_association: 'MEMBER',
  };
}

export function reviewCommentJson(ctx: Ctx, repo: WorldRepo, pr: WorldPr, c: WorldPr['reviewComments'][number]): Json {
  return {
    id: c.id,
    node_id: `PRRC_${c.id}`,
    pull_request_review_id: c.reviewId ?? null,
    diff_hunk: `@@ -${c.line},1 +${c.line},1 @@`,
    path: c.path,
    commit_id: pr.headSha,
    original_commit_id: pr.headSha,
    user: userJson(ctx, c.user),
    body: c.body,
    created_at: c.createdAt,
    updated_at: c.createdAt,
    html_url: `${ctx.web}/${repo.fullName}/pull/${pr.number}#discussion_r${c.id}`,
    pull_request_url: `${ctx.api}/repos/${repo.fullName}/pulls/${pr.number}`,
    author_association: 'MEMBER',
    line: c.line,
    original_line: c.line,
    side: 'RIGHT',
    ...(c.replyTo === undefined ? {} : { in_reply_to_id: c.replyTo }),
  };
}

export function issueCommentJson(ctx: Ctx, repo: WorldRepo, pr: WorldPr, c: WorldPr['issueComments'][number]): Json {
  return {
    id: c.id,
    node_id: `IC_${c.id}`,
    url: `${ctx.api}/repos/${repo.fullName}/issues/comments/${c.id}`,
    html_url: `${ctx.web}/${repo.fullName}/pull/${pr.number}#issuecomment-${c.id}`,
    issue_url: `${ctx.api}/repos/${repo.fullName}/issues/${pr.number}`,
    user: userJson(ctx, c.user),
    body: c.body,
    created_at: c.createdAt,
    updated_at: c.createdAt,
    author_association: 'MEMBER',
  };
}

export function checkRunJson(ctx: Ctx, repo: WorldRepo, pr: WorldPr, c: WorldPr['checks'][number]): Json {
  return {
    id: c.id,
    node_id: `CR_${c.id}`,
    name: c.name,
    head_sha: pr.headSha,
    external_id: '',
    url: `${ctx.api}/repos/${repo.fullName}/check-runs/${c.id}`,
    html_url: `${ctx.web}/${repo.fullName}/runs/${c.id}`,
    details_url: `${ctx.web}/${repo.fullName}/actions/runs/${c.id}`,
    status: c.status,
    conclusion: c.conclusion,
    started_at: c.startedAt,
    completed_at: c.completedAt,
    output: { title: null, summary: null, text: null, annotations_count: 0 },
    app: { id: 15368, slug: c.app, name: c.app, owner: { login: 'github', type: 'Organization' } },
    pull_requests: [{ number: pr.number, url: `${ctx.api}/repos/${repo.fullName}/pulls/${pr.number}` }],
  };
}

/** One entry of the combined status of a commit (`GET /commits/:ref/status`). */
export function statusJson(ctx: Ctx, repo: WorldRepo, pr: WorldPr, s: WorldPr['statuses'][number]): Json {
  return {
    id: s.id,
    node_id: `SC_${s.id}`,
    context: s.context,
    state: s.state,
    description: null,
    target_url: s.targetUrl,
    url: `${ctx.api}/repos/${repo.fullName}/statuses/${pr.headSha}`,
    created_at: s.createdAt,
    updated_at: s.createdAt,
  };
}

/** A PR as the search API shows it: an issue with a `pull_request` link. */
export function searchItemJson(ctx: Ctx, repo: WorldRepo, pr: WorldPr): Json {
  return {
    id: pr.id,
    node_id: `PR_${pr.id}`,
    number: pr.number,
    title: pr.title,
    state: pr.state,
    draft: pr.draft,
    user: userJson(ctx, pr.author),
    labels: pr.labels.map((name, i) => ({ id: pr.id * 10 + i, name, color: 'ededed', default: false })),
    created_at: pr.createdAt,
    updated_at: pr.updatedAt,
    closed_at: pr.closedAt,
    body: pr.body,
    repository_url: `${ctx.api}/repos/${repo.fullName}`,
    html_url: `${ctx.web}/${repo.fullName}/pull/${pr.number}`,
    url: `${ctx.api}/repos/${repo.fullName}/issues/${pr.number}`,
    pull_request: { url: `${ctx.api}/repos/${repo.fullName}/pulls/${pr.number}`, merged_at: pr.merged ? (pr.closedAt ?? pr.updatedAt) : null },
    score: 1,
  };
}

/** The effective rules on a branch from rulesets, as `GET /repos/:o/:r/rules/branches/:branch` lists them. */
export function ruleJsons(repo: WorldRepo, branch: string): Json[] {
  const out: Json[] = [];
  repo.rulesets.forEach((r, i) => {
    if (r.branch !== branch) return;
    const common = { ruleset_source_type: 'Repository', ruleset_source: repo.fullName, ruleset_id: 700 + i };
    if (r.requiredChecks.length > 0) {
      out.push({ type: 'required_status_checks', ...common, parameters: { strict_required_status_checks_policy: r.upToDate, required_status_checks: r.requiredChecks.map((context) => ({ context })) } });
    }
    if (r.requiredApprovals > 0 || r.threadResolution || r.codeOwnerReview) {
      out.push({
        type: 'pull_request', ...common,
        parameters: { required_approving_review_count: r.requiredApprovals, required_review_thread_resolution: r.threadResolution, dismiss_stale_reviews_on_push: r.dismissStale, require_code_owner_review: r.codeOwnerReview, require_last_push_approval: false },
      });
    }
  });
  return out;
}

/** Classic branch protection, as `GET /repos/:o/:r/branches/:branch/protection` shows it. */
export function protectionJson(ctx: Ctx, repo: WorldRepo): Json {
  const p = repo.protection as NonNullable<WorldRepo['protection']>;
  return {
    url: `${ctx.api}/repos/${repo.fullName}/branches/${p.branch}/protection`,
    ...(p.requiredChecks.length === 0 ? {} : { required_status_checks: { strict: p.upToDate, contexts: [...p.requiredChecks], checks: p.requiredChecks.map((context) => ({ context, app_id: null })) } }),
    ...(p.requiredApprovals === 0 && !p.codeOwnerReview ? {} : { required_pull_request_reviews: { required_approving_review_count: p.requiredApprovals, dismiss_stale_reviews: p.dismissStale, require_code_owner_reviews: p.codeOwnerReview } }),
    ...(p.threadResolution ? { required_conversation_resolution: { enabled: true } } : {}),
  };
}
