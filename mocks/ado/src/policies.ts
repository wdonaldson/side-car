import type { PolicyType } from './scenario.js';
import { guid, type World, type WorldPolicy, type WorldPr, type WorldProject, type WorldRepo } from './world.js';

/** Policy types, with the ids and names the service uses. */
export const POLICY_TYPES: Record<PolicyType, { id: string; displayName: string }> = {
  'minimum-reviewers': { id: 'fa4e907d-c16b-4a4c-9dfa-4906e5d171dd', displayName: 'Minimum number of reviewers' },
  'required-reviewers': { id: 'fd2167ab-b0be-447a-8ec8-39368250530e', displayName: 'Required reviewers' },
  build: { id: '0609b952-1397-4640-95ec-e00a01b2c241', displayName: 'Build' },
  'comment-requirements': { id: 'c6a1889d-b943-4856-b76f-9e46bb6b0df2', displayName: 'Comment requirements' },
  'work-item-linking': { id: '40e92b44-2fe1-4dd6-b3d8-74a9c21d0c6e', displayName: 'Work item linking' },
};

const latestPaths = (pr: WorldPr): string[] => pr.iterations.at(-1)?.changes.map((c) => c.path) ?? [];

function globToRegExp(pattern: string): RegExp {
  const body = pattern.replace(/[.+^${}()|[\]\\]/g, '\\$&').replace(/\*/g, '.*').replace(/\?/g, '.');
  return new RegExp(`^${body}$`, 'i');
}

/** Does this policy guard this PR's repository and target branch? */
export const guards = (policy: WorldPolicy, repo: WorldRepo, pr: WorldPr): boolean =>
  policy.isEnabled && (policy.repo === null || policy.repo === repo.name) && policy.refName === pr.targetRefName;

/**
 * The state of one policy on one PR. A scripted result in the scenario wins; otherwise it is
 * derived from votes, threads and linked work items, the way the service's own checks read.
 */
export function evaluate(pr: WorldPr, policy: WorldPolicy): { status: string; buildId: number | null } {
  const scripted = pr.scriptedEvaluations.find((e) => e.policyId === policy.id);
  if (scripted) return { status: scripted.status, buildId: scripted.buildId };
  const spec = policy.spec;
  const people = pr.reviewers.filter((r) => !r.isContainer);
  switch (policy.type) {
    case 'minimum-reviewers': {
      const counted = people.filter((r) => r.vote >= 5 && (spec.creatorVoteCounts === true || r.identity !== pr.createdBy));
      if (counted.length >= (spec.minimumApproverCount ?? 1)) return { status: 'approved', buildId: null };
      return { status: people.some((r) => r.vote < 0) ? 'rejected' : 'running', buildId: null };
    }
    case 'required-reviewers': {
      const patterns = (spec.filenamePatterns ?? []).map(globToRegExp);
      if (patterns.length > 0 && !latestPaths(pr).some((p) => patterns.some((re) => re.test(p)))) return { status: 'notApplicable', buildId: null };
      const required = (spec.requiredReviewers ?? []).map((name) => pr.reviewers.find((r) => r.identity === name));
      if (required.some((r) => r !== undefined && r.vote < 0)) return { status: 'rejected', buildId: null };
      return { status: required.every((r) => r !== undefined && r.vote >= 5) ? 'approved' : 'running', buildId: null };
    }
    case 'build':
      return { status: 'queued', buildId: null };
    case 'comment-requirements': {
      const open = pr.threads.some((t) => (t.status === 'active' || t.status === 'pending') && t.comments.some((c) => c.commentType !== 'system'));
      return { status: open ? 'rejected' : 'approved', buildId: null };
    }
    case 'work-item-linking':
      return { status: pr.workItems.length > 0 ? 'approved' : 'rejected', buildId: null };
  }
}

/** The identity ids a policy names as required reviewers. */
function requiredIds(world: World, project: WorldProject, names: readonly string[]): string[] {
  return names.flatMap((n) => {
    const person = world.identities.get(n);
    const team = project.teams.find((t) => t.name === n);
    return person ? [person.id] : team ? [team.id] : [];
  });
}

export function policySettings(world: World, project: WorldProject, policy: WorldPolicy): Record<string, unknown> {
  const spec = policy.spec;
  switch (policy.type) {
    case 'minimum-reviewers':
      return {
        minimumApproverCount: spec.minimumApproverCount ?? 1,
        creatorVoteCounts: spec.creatorVoteCounts ?? false,
        allowDownvotes: false,
        resetOnSourcePush: spec.resetOnSourcePush ?? false,
        requireVoteOnLastIteration: false,
      };
    case 'required-reviewers':
      return {
        requiredReviewerIds: requiredIds(world, project, spec.requiredReviewers ?? []),
        addedFilesOnly: false,
        ...(spec.filenamePatterns === undefined ? {} : { filenamePatterns: spec.filenamePatterns }),
        ...(spec.message === undefined ? {} : { message: spec.message }),
      };
    case 'build':
      return {
        buildDefinitionId: 1 + (parseInt(guid(`build:${spec.buildName ?? policy.id}`).slice(0, 4), 16) % 900),
        displayName: spec.buildName ?? 'Build',
        queueOnSourceUpdateOnly: true,
        manualQueueOnly: false,
        validDuration: 720,
      };
    default:
      return {};
  }
}
