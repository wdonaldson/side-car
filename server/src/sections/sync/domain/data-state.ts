import type { SyncCycleRow } from '@prdash/contracts';
import type { DataCredential, DataPhase, DataStateResponse, DataStateSource, SyncSourceStatus } from '@prdash/shared';

/**
 * Why a screen may be empty (F18 story 8, plan D13): one answer from the sources, their sync state and what the snapshots hold, so no
 * screen infers it from an empty list. Pure. Unknown stays unknown: a count that could not be read is null, and a credential no poll
 * has used yet is `unknown`, never `ok`.
 */
export interface SourceFacts {
  /** The status the Synced chip shows. */
  status: SyncSourceStatus;
  /** The newest cycle, whatever its state: the credential's state is read from how it ended. */
  latest: SyncCycleRow | undefined;
}

export interface DataStateInput {
  sources: readonly SourceFacts[];
  /** Open PRs in the snapshots, or null when they could not be counted. */
  openPrs: number | null;
}

/** The words `cycle.ts` writes when the platform refused the credential, and the start of `CredentialUnavailable`'s message. */
const REFUSED = 'credential rejected';
const UNAVAILABLE = /^The credential ".*" is unavailable/;

function credentialOf({ status, latest }: SourceFacts): DataCredential {
  if (latest?.state === 'failed' && latest.partialReason === REFUSED) return 'refused';
  if (latest?.state === 'failed' && latest.partialReason !== null && UNAVAILABLE.test(latest.partialReason)) return 'missing';
  // A poll that got as far as the platform (it finished, or stopped short on a limit) used the credential and was let in.
  if (status.lastGoodSyncAt !== null || latest?.state === 'ok' || latest?.state === 'partial') return 'ok';
  return 'unknown';
}

const needsAttention = (state: SyncSourceStatus['state'], credential: DataCredential): boolean => state === 'failed' || state === 'partial' || credential === 'refused' || credential === 'missing';

/** Lower is worse: what the user must act on first. */
const SEVERITY: Record<SyncSourceStatus['state'], number> = { failed: 0, partial: 1, syncing: 2, never: 3, stale: 4, synced: 5 };
const rank = (s: DataStateSource): number => (s.credential === 'refused' || s.credential === 'missing' ? -1 : SEVERITY[s.state]);

export function dataStateOf(input: DataStateInput): DataStateResponse {
  const sources: DataStateSource[] = input.sources
    .map((f): DataStateSource => ({
      sourceId: f.status.sourceId,
      displayName: f.status.displayName,
      state: f.status.state,
      ...(f.status.reason === undefined ? {} : { reason: f.status.reason }),
      ...(f.status.resumeAt === undefined ? {} : { resumeAt: f.status.resumeAt }),
      credential: credentialOf(f),
    }))
    .map((s, i) => ({ s, i }))
    .sort((a, b) => rank(a.s) - rank(b.s) || a.i - b.i)
    .map(({ s }) => s);

  const anySynced = input.sources.some((f) => f.status.lastGoodSyncAt !== null);
  let phase: DataPhase;
  if (sources.length === 0) phase = 'no-source';
  else if (sources.some((s) => needsAttention(s.state, s.credential))) phase = 'problem';
  else if (!anySynced && sources.every((s) => s.state === 'never' || s.state === 'syncing')) phase = 'first-sync';
  else phase = 'ready';

  // Nothing has synced well, so nothing in the snapshots is a fact about the user's sources.
  const openPrs = anySynced ? input.openPrs : null;
  return { phase, sources, openPrs };
}
