import type { SourceView } from '@prdash/shared';

export const PLATFORM_NAME: Readonly<Record<SourceView['platform'], string>> = { github: 'GitHub', ado: 'Azure DevOps' };

export const EDITION_NAME: Readonly<Record<string, string>> = {
  'github.com': 'GitHub.com',
  ghec: 'GitHub Enterprise Cloud',
  ghes: 'GitHub Enterprise Server',
  'ado-services': 'Azure DevOps Services',
  'ado-server': 'Azure DevOps Server',
};

/** What the add flow offers in v0.1: Azure DevOps Server is registered in the service but comes later. */
export const OFFERED: Readonly<Record<SourceView['platform'], readonly string[]>> = {
  github: ['github.com', 'ghec', 'ghes'],
  ado: ['ado-services'],
};

export type Tone = 'neutral' | 'info' | 'success' | 'warning' | 'danger';

/** What a source's access says, in words, and what to do about it. `ok` says nothing. */
export const SOURCE_ACCESS_TEXT: Readonly<Record<Exclude<SourceView['access'], 'ok'>, { label: string; hint: string }>> = {
  'no-access': { label: 'No access', hint: 'The credential is refused or cannot read anything here. Check it in Settings, then rediscover.' },
  'sso-required': { label: 'Needs SSO authorisation', hint: 'Authorise the token for the organisation with single sign-on, then rediscover.' },
  unreachable: { label: 'Unreachable', hint: 'The host could not be reached. What was found last time is kept.' },
};

export const NODE_ACCESS_TEXT: Readonly<Record<'no-access' | 'sso-required', string>> = {
  'no-access': 'No access',
  'sso-required': 'SSO required',
};

const pluralise = (n: number, one: string, many = `${one}s`): string => `${n} ${n === 1 ? one : many}`;

/** "2 organisations and 14 repositories" for the top-level nodes the platform calls organisations or projects. */
export function describeTree(source: Pick<SourceView, 'nodes' | 'platform'>): string {
  const repos = source.nodes.filter((n) => n.level === 'repo').length;
  const top = source.nodes.length - repos;
  const topName = source.platform === 'ado' ? pluralise(top, 'project') : pluralise(top, 'organisation');
  return `${topName} and ${pluralise(repos, 'repository', 'repositories')}`;
}

export function ago(at: number, now: number): string {
  const s = Math.max(0, Math.round((now - at) / 1000));
  if (s < 60) return 'just now';
  const m = Math.round(s / 60);
  if (m < 60) return `${pluralise(m, 'minute')} ago`;
  const h = Math.round(m / 60);
  if (h < 48) return `${pluralise(h, 'hour')} ago`;
  return `${pluralise(Math.round(h / 24), 'day')} ago`;
}
