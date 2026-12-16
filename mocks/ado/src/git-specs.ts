import type { BranchSpec, ChangeSpec, RepoSpec } from '@prdash/mock-shared';
import type { AdoScenario } from './scenario.js';

const branchOf = (ref: string): string => ref.replace(/^refs\/heads\//, '');
const STATUS = { add: 'added', edit: 'modified', delete: 'removed', rename: 'renamed' } as const;

/** What the scenario says about each repo, as git history to build: one branch per PR source, stacked where the PR is. */
export function repoSpecs(s: AdoScenario): RepoSpec[] {
  return s.ado.projects.flatMap((project) =>
    project.repos.map((r): RepoSpec => {
      const defaultBranch = branchOf(r.defaultBranch ?? 'main');
      const branches: BranchSpec[] = [];
      for (const pr of r.prs ?? []) {
        const source = branchOf(pr.sourceBranch);
        if (branches.some((b) => b.name === source) || source === defaultBranch) continue;
        const target = branchOf(pr.targetBranch ?? defaultBranch);
        const changes: ChangeSpec[] = (pr.iterations?.at(-1)?.changes ?? []).map((c) => ({
          path: c.path.replace(/^\//, ''),
          status: STATUS[c.changeType ?? 'edit'],
          ...(c.originalPath === undefined ? {} : { previousPath: c.originalPath.replace(/^\//, '') }),
        }));
        branches.push({ name: source, ...(target === defaultBranch ? {} : { from: target }), message: pr.title, changes });
      }
      return { id: `${project.name}/${r.name}`, defaultBranch, files: r.files ?? {}, branches };
    }),
  );
}
