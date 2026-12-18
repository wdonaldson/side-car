import { continuation } from '../paging.js';
import { POLICY_TYPES } from '../policies.js';
import { applicablePolicies, artifactId, evaluationJson, policyConfigJson } from '../shapes.js';
import type { RouteGroup } from './context.js';

export const policyRoutes: RouteGroup = (d) => {
  const { route, list, cur, fail, notFound, noPr, projectsOf } = d;
  // --- policies
  route('/policy/configurations', ({ project, q, req, reply, ctx, cap }) => {
    const rows = projectsOf(project).flatMap((p) => p.policies.map((pol) => ({ p, pol }))).filter(({ p, pol }) => {
      const repoId = pol.repo === null ? null : p.repos.find((r) => r.name === pol.repo)?.id;
      const repoOk = q['repositoryId'] === undefined || repoId === null || repoId === q['repositoryId'];
      const refOk = q['refName'] === undefined || pol.refName === q['refName'];
      const typeOk = q['policyType'] === undefined || q['policyType'] === POLICY_TYPES[pol.type].id;
      return repoOk && refOk && typeOk;
    }).sort((a, b) => a.pol.id - b.pol.id);
    return list(continuation(req, reply, rows, cap).map(({ p, pol }) => policyConfigJson(ctx, p, pol)));
  });
  route('/policy/configurations/:id', ({ project, params, reply, ctx }) => {
    for (const p of projectsOf(project)) {
      const pol = p.policies.find((x) => x.id === Number(params['id']));
      if (pol) return policyConfigJson(ctx, p, pol);
    }
    return notFound(reply, `The policy configuration ${params['id']}`);
  });
  route('/policy/evaluations', ({ project, q, reply, ctx }) => {
    const wanted = q['artifactId'];
    if (wanted === undefined || wanted === '') return fail(reply, 400, 'The artifactId query parameter is required.', 'ArgumentException');
    for (const { pr: x, repo } of cur.world.allPrs(project)) {
      if (artifactId(repo.project, x) !== wanted) continue;
      return list(applicablePolicies(repo.project, repo, x).map((pol) => evaluationJson(ctx, repo, x, pol)));
    }
    return noPr(reply);
  }, { preview: true });
};
