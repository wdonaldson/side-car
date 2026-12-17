import type { ChangedPath, PullRequestDetail } from '@prdash/contracts';

/**
 * The files of the revision the PR is at now: the one pushed last (a commit on GitHub, an iteration on Azure DevOps). An earlier
 * revision's files are history, not the change under review. A PR whose files carry no revision we know shows them all.
 */
export function currentFiles(detail: Pick<PullRequestDetail, 'files' | 'revisions'>): readonly ChangedPath[] {
  const { files, revisions } = detail;
  const latest = revisions.reduce<(typeof revisions)[number] | undefined>((a, r) => (a === undefined || r.pushedAt >= a.pushedAt ? r : a), undefined)?.revisionId;
  const current = latest === undefined ? files : files.filter((f) => f.revisionId === latest);
  return current.length > 0 ? current : files;
}
