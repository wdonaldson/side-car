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
}

export const githubPlatform: SourcePlatform = {
  platform: 'github',
  editions: GITHUB_EDITIONS,
  topLevel: 'org',
  normaliseUrl: (edition, typed) => normaliseGithubUrl(edition, typed),
  sourceId: (edition, baseUrl) => `gh:${githubEdition(edition).host(baseUrl)}`,
  displayName: (edition, baseUrl) => githubEdition(edition).host(baseUrl),
};

/** Azure DevOps: the source is an organisation (Services) or a collection (Server), and what hangs under it are projects. The UI offers Services in v0.1 (plan D9); Server is registered. */
export const adoPlatform: SourcePlatform = {
  platform: 'ado',
  editions: ADO_EDITIONS,
  topLevel: 'project',
  normaliseUrl: (edition, typed) => normaliseAdoUrl(edition, typed),
  sourceId: (edition, baseUrl) => `ado:${adoEdition(edition).host(baseUrl)}`,
  displayName: (_edition, baseUrl) => decodeURIComponent(new URL(baseUrl).pathname.split('/').filter((s) => s !== '').pop() ?? new URL(baseUrl).host),
};
