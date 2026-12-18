import type { FactDefinition, FactProvider, PrKey, PullRequestDetail } from '@prdash/contracts';
import { EXTENSION_CONTRACT_VERSION } from '@prdash/contracts';
import { factDefinition } from '../../criteria/index.js';
import type { PrCache } from '../../sync/index.js';

// The PR's own plain facts (F04 T006, AC-F04-1.1, plan D3): what the detectors read and nobody provided in the installed app. It is
// stratum 0 and reads sync's cached PR. A fact the PR does not say is left out, so it reads `unknown`: assignees and trailers cached
// before F04 (or not readable on the platform) are absent, and an empty list is the platform's "none", never confused with it.

export const PR_PROVIDER_ID = 'facts.pr';

export interface PrFactsDeps {
  prs: Pick<PrCache, 'get'>;
}

const FACTS = [
  'platform', 'repo', 'baseBranch', 'headBranch', 'labels', 'isDraft', 'createdAt', 'author.login', 'author.accountKind', 'assignees', 'commits.trailers',
] as const;

const defs = (ids: readonly string[]): FactDefinition[] =>
  ids.map((id) => {
    const d = factDefinition(id);
    if (d === undefined) throw new Error(`the fact catalogue does not define "${id}"`);
    return d;
  });

/** The platform of a source id (`gh:` GitHub, `ado:` Azure DevOps); nothing for one this code does not know. */
const platformOf = (sourceId: string): 'github' | 'ado' | undefined => (sourceId.startsWith('gh:') ? 'github' : sourceId.startsWith('ado:') ? 'ado' : undefined);

/** The facts one cached PR gives, as the engine reads them. Pure, so the test and the provider share it. */
export function prFacts(sourceId: string, d: Pick<PullRequestDetail, 'repo' | 'baseRef' | 'headRef' | 'labels' | 'draft' | 'createdAt' | 'author' | 'assignees' | 'commitTrailers'>): Map<string, unknown> {
  const out = new Map<string, unknown>();
  const platform = platformOf(sourceId);
  if (platform !== undefined) out.set('platform', platform);
  out.set('repo', d.repo);
  out.set('baseBranch', d.baseRef);
  out.set('headBranch', d.headRef);
  out.set('labels', [...d.labels]);
  out.set('isDraft', d.draft);
  out.set('createdAt', d.createdAt);
  out.set('author.login', d.author.login);
  out.set('author.accountKind', d.author.kind);
  if (d.assignees !== undefined) out.set('assignees', d.assignees.map((a) => a.login));
  // Each trailer line is led by a newline, so a rule can match a trailer key at the start of a line, not as a substring: the literal `\nCo-Authored-By: Claude`
  // finds the real line and not `Not-Co-Authored-By: Claude` (F04 T023, AC-F04-1.1). No trailers is the empty text, which is known.
  if (d.commitTrailers !== undefined) out.set('commits.trailers', d.commitTrailers.map((t) => `\n${t}`).join(''));
  return out;
}

export function createPrFactProvider(deps: PrFactsDeps): FactProvider {
  return {
    id: PR_PROVIDER_ID,
    contract: 'fact-provider',
    contractVersion: EXTENSION_CONTRACT_VERSION,
    stratum: 0,
    facts: defs(FACTS),
    async provide(pr: PrKey, _principal, into) {
      const cached = await deps.prs.get(pr);
      if (cached === undefined) return;
      for (const [id, value] of prFacts(cached.sourceId, cached.detail)) into.set(id, value);
    },
  };
}
