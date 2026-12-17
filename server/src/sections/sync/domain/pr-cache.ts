import type { PrKey, PullRequestDetail } from '@prdash/contracts';

/**
 * The repo scope a PR sits in, read off its key: `gh:github.com/acme/api#123` is in `gh:github.com/acme/api`, and
 * `ado:dev.azure.com/contoso/Payments/ledger!456` in `ado:dev.azure.com/contoso/Payments/ledger`. A transfer changes the key,
 * so the scope follows it.
 */
export function scopeKeyOf(prKey: PrKey): string {
  const m = /^(.+)[#!]\d+$/.exec(prKey);
  if (m?.[1] === undefined) throw new Error(`"${prKey}" is not a pull request key (expected <scope>#<number> or <scope>!<number>).`);
  return m[1];
}

/**
 * A force push rewrites history, so the platform stops listing the revision it replaced; the cache keeps it (with its changed
 * files), because "what changed since I last looked" and a vote on the old push still point at it. Revisions the platform still
 * lists are its own, files included. Returns `next` itself when nothing was kept, and never changes either argument.
 */
export function keepEarlierRevisions(previous: PullRequestDetail | undefined, next: PullRequestDetail): PullRequestDetail {
  if (previous === undefined) return next;
  const listed = new Set(next.revisions.map((r) => r.revisionId));
  const kept = previous.revisions.filter((r) => !listed.has(r.revisionId));
  if (kept.length === 0) return next;
  const keptIds = new Set(kept.map((r) => r.revisionId));
  const covered = new Set(next.files.map((f) => f.revisionId));
  return {
    ...next,
    revisions: [...kept, ...next.revisions],
    files: [...previous.files.filter((f) => keptIds.has(f.revisionId) && !covered.has(f.revisionId)), ...next.files],
  };
}
