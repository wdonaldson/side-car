import type { SourceRow } from '@prdash/contracts';
import { ADO_EDITIONS, GITHUB_EDITIONS, adoEdition, githubEdition, normaliseAdoUrl, normaliseGithubUrl } from '../../connectors/index.js';

/**
 * What the add flow needs to know about a platform before it calls a connector: which editions exist, how a typed address
 * becomes the stored base URL, and what the source's id and label are. The mapping code never branches on the host; this is
 * the one place that does, as data, the way the editions of the connectors are.
 */
export interface SourcePlatform {
  /** `SourceConnector.platform` of the connector that serves it. */
  readonly platform: SourceRow['platform'];
  readonly editions: readonly string[];
  /** What the platform calls the top level under a source: an organisation on GitHub, a project on Azure DevOps. */
  readonly topLevel: 'org' | 'project';
  /** The stored base URL for what the user typed. Throws an `Error` whose message is fit to show. */
  normaliseUrl(edition: string, typed: string): string;
  /** `gh:github.com`, `ado:dev.azure.com/contoso`: the key every scope under the source starts with. */
  sourceId(edition: string, baseUrl: string): string;
  displayName(edition: string, baseUrl: string): string;
  /**
   * Where git reads one repository, for the Test of a git credential: over HTTPS (never with a user name or password in it) or
   * over ssh. `rest` is the repository's key without the source's: `owner/repo` on GitHub, `project/repo` on Azure DevOps.
   * Undefined when the platform has no such address (Azure DevOps Server over ssh).
   */
  remoteUrl?(edition: string, baseUrl: string, rest: string, via: 'https' | 'ssh'): string | undefined;
}

export const githubPlatform: SourcePlatform = {
  platform: 'github',
  editions: GITHUB_EDITIONS,
  topLevel: 'org',
  normaliseUrl: (edition, typed) => normaliseGithubUrl(edition, typed),
  sourceId: (edition, baseUrl) => `gh:${githubEdition(edition).host(baseUrl)}`,
  displayName: (edition, baseUrl) => githubEdition(edition).host(baseUrl),
  remoteUrl: (edition, baseUrl, rest, via) => (via === 'https' ? `${baseUrl}/${rest}.git` : `git@${githubEdition(edition).host(baseUrl)}:${rest}.git`),
};

/** Azure DevOps: the source is an organisation (Services) or a collection (Server), and what hangs under it are projects. The UI offers Services in v0.1 (plan D9); Server is registered. */
export const adoPlatform: SourcePlatform = {
  platform: 'ado',
  editions: ADO_EDITIONS,
  topLevel: 'project',
  normaliseUrl: (edition, typed) => normaliseAdoUrl(edition, typed),
  sourceId: (edition, baseUrl) => `ado:${adoEdition(edition).host(baseUrl)}`,
  displayName: (_edition, baseUrl) => decodeURIComponent(new URL(baseUrl).pathname.split('/').filter((s) => s !== '').pop() ?? new URL(baseUrl).host),
  remoteUrl: (edition, baseUrl, rest, via) => {
    const [project, repo] = [rest.slice(0, rest.indexOf('/')), rest.slice(rest.indexOf('/') + 1)];
    if (via === 'https') return `${baseUrl}/${encodeURIComponent(project)}/_git/${encodeURIComponent(repo)}`;
    // Azure DevOps Services serves ssh at ssh.dev.azure.com under `v3/<organisation>/<project>/<repo>`; Server has no such address here.
    if (edition !== 'ado-services') return undefined;
    const org = new URL(baseUrl).pathname.split('/').filter((x) => x !== '')[0];
    return org === undefined ? undefined : `git@ssh.dev.azure.com:v3/${org}/${encodeURIComponent(project)}/${encodeURIComponent(repo)}`;
  },
};
