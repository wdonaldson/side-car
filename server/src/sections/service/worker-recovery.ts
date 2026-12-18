import type { CleanupReport } from './cleanup.js';

/** What the start-up cleanup did, in a sentence for the Activity log; empty when it did nothing. */
export function describeRecovery(cleanup: CleanupReport): string {
  const recovered = cleanup.recoveredJobs;
  const cleaned = [
    recovered.length > 0 && `${recovered.length} job${recovered.length === 1 ? '' : 's'} recovered`,
    cleanup.killedOrphans.length > 0 && `${cleanup.killedOrphans.length} orphan process${cleanup.killedOrphans.length === 1 ? '' : 'es'} stopped`,
    cleanup.removedWorktrees.length > 0 && `${cleanup.removedWorktrees.length} worktree${cleanup.removedWorktrees.length === 1 ? '' : 's'} removed`,
    cleanup.removedTemp.length > 0 && `${cleanup.removedTemp.length} temp folder${cleanup.removedTemp.length === 1 ? '' : 's'} removed`,
  ].filter((x): x is string => typeof x === 'string');
  return cleaned.join(', ');
}
