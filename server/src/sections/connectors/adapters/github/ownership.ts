import type { OwnershipRule } from '@prdash/contracts';
import { ConnectorFailure } from '../../domain/errors.js';
import { parseCodeowners } from '../../domain/codeowners.js';
import type { GithubClient } from './client.js';
import { readRequirements } from './pull-request.js';
import { isRepo } from './names.js';
import { RepoInfo, parseResponse } from './schema.js';

/** Where GitHub looks for the file, in this order; the first that exists is the one in force. */
export const CODEOWNERS_PATHS = ['.github/CODEOWNERS', 'CODEOWNERS', 'docs/CODEOWNERS'] as const;

/**
 * The repo's CODEOWNERS at `ref`, as ordered rules (the last match wins: `matchCodeowners`). No file is no rules, not a
 * failure. Whether an owner's review is required comes from the default branch's protection or rulesets (the branch the
 * file applies to); where that cannot be read (no admin rights) it is `false`, which only means "not known to be required".
 * Lines GitHub would skip are skipped and logged by line number, never by content.
 */
export async function readOwnershipRules(
  client: GithubClient,
  repo: string,
  ref: string,
  log: { info(msg: string, f?: Record<string, unknown>): void },
): Promise<OwnershipRule[]> {
  if (!isRepo(repo)) throw new Error('getOwnershipRules: repo must be owner/name');
  const text = await firstFile(client, repo, ref);
  if (text === undefined) return [];
  const [owner, name] = repo.split('/') as [string, string];
  const required = await ownersRequired(client, owner, name);
  const { rules, problems } = parseCodeowners(text, { required });
  if (problems.length > 0) log.info('github.codeowners.skipped', { repo, lines: problems.map((p) => p.line) });
  return rules;
}

async function firstFile(client: GithubClient, repo: string, ref: string): Promise<string | undefined> {
  for (const path of CODEOWNERS_PATHS) {
    try {
      const res = await client.get(`/repos/${repo}/contents/${path.split('/').map(encodeURIComponent).join('/')}?ref=${encodeURIComponent(ref)}`, { accept: 'application/vnd.github.raw+json', what: `${repo}/${path}` });
      return new TextDecoder('utf-8').decode(await res.bytes());
    } catch (e) {
      if (e instanceof ConnectorFailure && e.code === 'not-found') continue;
      throw e;
    }
  }
  return undefined;
}

async function ownersRequired(client: GithubClient, owner: string, repo: string): Promise<boolean> {
  try {
    const info = parseResponse(RepoInfo, `${owner}/${repo}`, await (await client.get(`/repos/${owner}/${repo}`, { what: `${owner}/${repo}` })).json());
    return (await readRequirements(client, owner, repo, info.default_branch)).codeOwners;
  } catch (e) {
    if (e instanceof ConnectorFailure && (e.code === 'no-access' || e.code === 'not-found')) return false;
    throw e;
  }
}
