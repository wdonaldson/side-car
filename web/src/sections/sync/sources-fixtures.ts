// A small fictional set of sources for the tests and stories of the panel (Contoso and Acme only). The service's own data
// comes from the mocks; this is only what these tests need.
import { ApiError, type ApiClient, type SourceView } from '@prdash/shared';
import type { SourcesApi } from './SourcesPanel.js';

export const NOW = Date.UTC(2026, 11, 16, 12, 0, 0);

export const GITHUB_SOURCE: SourceView = {
  id: 'gh:github.com', platform: 'github', edition: 'github.com', baseUrl: 'https://github.com', displayName: 'github.com', addedAt: NOW - 86_400_000, lastDiscoveredAt: NOW - 5 * 60_000, access: 'ok',
  identity: { login: 'priya-raman', kind: 'person', displayName: 'Priya Raman', groupsReadable: true },
  nodes: [
    { key: 'gh:github.com/contoso', level: 'org', name: 'contoso', access: 'ok', archived: false },
    { key: 'gh:github.com/contoso/web-app', level: 'repo', parent: 'gh:github.com/contoso', name: 'web-app', access: 'ok', archived: false },
    { key: 'gh:github.com/contoso/billing-api', level: 'repo', parent: 'gh:github.com/contoso', name: 'billing-api', access: 'ok', archived: false },
    { key: 'gh:github.com/contoso/old-tools', level: 'repo', parent: 'gh:github.com/contoso', name: 'old-tools', access: 'ok', archived: true },
    { key: 'gh:github.com/acme-sso', level: 'org', name: 'acme-sso', access: 'sso-required', archived: false },
  ],
};

export const ADO_SOURCE: SourceView = {
  id: 'ado:dev.azure.com/contoso', platform: 'ado', edition: 'ado-services', baseUrl: 'https://dev.azure.com/contoso', displayName: 'contoso', addedAt: NOW - 3_600_000, lastDiscoveredAt: NOW - 30_000, access: 'ok',
  identity: { login: 'tomas.berg@contoso.example', kind: 'person', groupsReadable: false },
  nodes: [
    { key: 'ado:dev.azure.com/contoso/Billing Platform', level: 'project', name: 'Billing Platform', access: 'ok', archived: false },
    { key: 'ado:dev.azure.com/contoso/Billing Platform/billing-api', level: 'repo', parent: 'ado:dev.azure.com/contoso/Billing Platform', name: 'billing-api', access: 'ok', archived: false },
    { key: 'ado:dev.azure.com/contoso/Payroll', level: 'project', name: 'Payroll', access: 'no-access', archived: false },
  ],
};

export const UNREACHABLE_SOURCE: SourceView = { ...GITHUB_SOURCE, id: 'gh:ghe.contoso.test', edition: 'ghes', baseUrl: 'https://ghe.contoso.test', displayName: 'ghe.contoso.test', access: 'unreachable' };

export interface FakeSourcesOptions {
  sources?: SourceView[];
  /** Makes the first read of the list fail. */
  failList?: boolean;
  /** What the next add answers instead of succeeding. */
  failAdd?: ApiError;
  failRediscover?: ApiError;
  failRemove?: ApiError;
}

/** An in-memory stand-in for the four Sources routes, with a record of what was asked. */
export function fakeSourcesApi(opts: FakeSourcesOptions = {}): SourcesApi & ApiClient & { added: unknown[]; rediscovered: string[]; removed: string[] } {
  let sources = [...(opts.sources ?? [GITHUB_SOURCE, ADO_SOURCE])];
  let failList = opts.failList === true;
  const added: unknown[] = [];
  const rediscovered: string[] = [];
  const removed: string[] = [];
  return {
    added, rediscovered, removed,
    sources: () => {
      if (failList) {
        failList = false;
        return Promise.reject(new ApiError(500, 'internal', 'The service had a problem.'));
      }
      return Promise.resolve({ sources });
    },
    addSource: (body: { platform: 'github' | 'ado'; edition: string; url: string; credentialRef?: string }) => {
      added.push(body);
      if (opts.failAdd !== undefined) return Promise.reject(opts.failAdd);
      const next: SourceView = body.platform === 'ado' ? { ...ADO_SOURCE, id: `ado:${body.url}`, displayName: body.url.split('/').pop() ?? body.url } : { ...GITHUB_SOURCE, id: `gh:${body.url}`, displayName: body.url, edition: body.edition };
      sources = [...sources, next];
      return Promise.resolve(next);
    },
    rediscoverSource: ({ id }: { id: string }) => {
      rediscovered.push(id);
      if (opts.failRediscover !== undefined) return Promise.reject(opts.failRediscover);
      const found = sources.find((s) => s.id === id);
      return found === undefined ? Promise.reject(new ApiError(404, 'not-found', 'That source is not connected.')) : Promise.resolve({ ...found, lastDiscoveredAt: NOW });
    },
    removeSource: ({ id }: { id: string }) => {
      removed.push(id);
      if (opts.failRemove !== undefined) return Promise.reject(opts.failRemove);
      sources = sources.filter((s) => s.id !== id);
      return Promise.resolve({ removed: true as const });
    },
  } as unknown as SourcesApi & ApiClient & { added: unknown[]; rediscovered: string[]; removed: string[] };
}
