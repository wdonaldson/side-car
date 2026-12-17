import type { SourceRow } from '@prdash/contracts';

/**
 * Where a PR lives on its platform (F05 T016, FR-016): one builder for every surface that links out. `repo` is `owner/repo` on
 * GitHub and `project/repo` on Azure DevOps, as the PR detail names it. The address comes only from the source's own web address,
 * the repository and the number: never from PR text. A source address that is not a web address gives a string that is not one
 * either, and the web makes no link from it.
 */
export function webUrlOf(source: Pick<SourceRow, 'platform' | 'baseUrl'>, repo: string, number: number): string {
  const parts = repo.split('/').map(encodeURIComponent);
  if (source.platform === 'github') {
    const origin = originOf(source.baseUrl);
    return `${origin}/${parts.join('/')}/pull/${String(number)}`;
  }
  // Azure DevOps: <address of the organisation or collection>/<project>/_git/<repo>/pullrequest/<n>.
  const root = source.baseUrl.replace(/\/+$/, '');
  const project = parts[0] ?? '';
  const name = parts.slice(1).join('/');
  return `${root}/${project}/_git/${name}/pullrequest/${String(number)}`;
}

function originOf(baseUrl: string): string {
  try {
    return new URL(baseUrl).origin;
  } catch {
    return baseUrl.replace(/\/+$/, '');
  }
}
