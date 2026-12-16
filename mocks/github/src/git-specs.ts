import type { BranchSpec, RepoSpec } from '@prdash/mock-shared';
import type { Scenario } from './scenario.js';

/** What the scenario says about each repo, as git history to build: one branch per PR head, stacked where the PR is. */
export function repoSpecs(s: Scenario): RepoSpec[] {
  return s.repos.map((r) => {
    const defaultBranch = r.defaultBranch ?? 'main';
    const branches: BranchSpec[] = [];
    const extraRefs: { ref: string; branch: string }[] = [];
    for (const pr of r.prs ?? []) {
      if (branches.some((b) => b.name === pr.headRef) || pr.headRef === defaultBranch) continue;
      const base = pr.baseRef ?? defaultBranch;
      branches.push({
        name: pr.headRef,
        ...(base === defaultBranch ? {} : { from: base }),
        message: pr.title,
        changes: (pr.files ?? []).map((f) => ({
          path: f.filename,
          status: f.status ?? 'modified',
          additions: f.additions,
          deletions: f.deletions,
          ...(f.previousFilename === undefined ? {} : { previousPath: f.previousFilename }),
        })),
      });
      extraRefs.push({ ref: `refs/pull/${pr.number}/head`, branch: pr.headRef });
    }
    return { id: `${r.org}/${r.name}`, defaultBranch, files: r.files ?? {}, branches, extraRefs };
  });
}
