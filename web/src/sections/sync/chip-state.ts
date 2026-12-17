import type { SyncSourceStatus, SyncState } from '@prdash/shared';
import { ago } from './labels.js';

/**
 * What the Synced chip says, from the status of every source (FR-011). The worst state wins, so a problem is never hidden behind a
 * source that is fine, and the words say the same thing the colour would: nothing here depends on colour alone.
 */
export interface ChipView {
  state: SyncState | 'none';
  /** The chip's text. */
  label: string;
  /** One line per source, for the title and for a screen reader. */
  lines: string[];
}

/** Highest first: the state that decides what the chip shows. */
const PRECEDENCE: readonly SyncState[] = ['syncing', 'failed', 'partial', 'stale', 'never', 'synced'];

const clock = (at: number): string => new Date(at).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });

export function describeSource(s: SyncSourceStatus, now: number): string {
  switch (s.state) {
    case 'never': return `${s.displayName}: not synced yet`;
    case 'syncing': return `${s.displayName}: syncing`;
    case 'synced': return `${s.displayName}: synced ${ago(s.lastGoodSyncAt ?? now, now)}`;
    case 'stale': return `${s.displayName}: stale, last synced ${ago(s.lastGoodSyncAt ?? now, now)}`;
    case 'partial': return `${s.displayName}: partial sync${s.reason === undefined ? '' : ` (${s.reason})`}${s.resumeAt === undefined ? '' : `, retrying at ${clock(s.resumeAt)}`}`;
    case 'failed': return `${s.displayName}: sync failed${s.reason === undefined ? '' : ` (${s.reason})`}`;
  }
}

export function chipView(sources: readonly SyncSourceStatus[], now: number): ChipView {
  if (sources.length === 0) return { state: 'none', label: '', lines: [] };
  const lines = sources.map((s) => describeSource(s, now));
  const state = PRECEDENCE.find((p) => sources.some((s) => s.state === p)) ?? 'synced';
  const of = sources.filter((s) => s.state === state);
  const oldest = (list: readonly SyncSourceStatus[]): number => Math.min(...list.map((s) => s.lastGoodSyncAt ?? now));
  switch (state) {
    case 'syncing': return { state, label: 'Syncing…', lines };
    case 'failed': return { state, label: 'Sync failed', lines };
    case 'partial': {
      const resume = of.flatMap((s) => (s.resumeAt === undefined ? [] : [s.resumeAt]));
      return { state, label: resume.length === 0 ? 'Partial sync' : `Partial sync, retrying at ${clock(Math.min(...resume))}`, lines };
    }
    case 'stale': return { state, label: `Stale: synced ${ago(oldest(of), now)}`, lines };
    case 'never': return { state, label: 'Not synced yet', lines };
    case 'synced': return { state, label: `Synced ${ago(oldest(of), now)}`, lines };
    case 'none': return { state, label: '', lines };
  }
}
