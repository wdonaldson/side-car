import type { SyncSourceStatus } from '@prdash/shared';
import type { SyncNoticeProps } from '../../ui/index.js';
import { ago } from './labels.js';

/**
 * What the notice above the lists says (AC-F18-3.3, AC-F18-3.8), from the status of every source. The service gives a state and
 * a short reason; this names the one problem that matters most, so a list is never left silent about a source that is not
 * delivering. States the Synced chip already says well (stale, not synced yet, synced) show no notice: nothing is wrong that
 * the user can act on.
 */
export type NoticeView = Pick<SyncNoticeProps, 'kind' | 'source' | 'cachedAgo' | 'missing' | 'retryIn'>;

const credentialRejected = (s: SyncSourceStatus): boolean => s.state === 'failed' && s.reason === 'credential rejected';
const rateLimited = (s: SyncSourceStatus): boolean => s.state === 'partial' && s.resumeAt !== undefined && /rate/i.test(s.reason ?? '');

const names = (list: readonly SyncSourceStatus[]): string => (list.length <= 2 ? list.map((s) => s.displayName).join(' and ') : `${list.length} sources`);

const inWords = (at: number, now: number): string => {
  const m = Math.max(1, Math.ceil((at - now) / 60_000));
  if (m <= 90) return `in ${m} ${m === 1 ? 'minute' : 'minutes'}`;
  return `at ${new Date(at).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}`;
};

export function noticeFor(sources: readonly SyncSourceStatus[], now: number, online: boolean): NoticeView | undefined {
  const goods = sources.flatMap((s) => (s.lastGoodSyncAt === null ? [] : [s.lastGoodSyncAt]));
  if (!online) return { kind: 'offline', ...(goods.length === 0 ? {} : { cachedAgo: ago(Math.max(...goods), now) }) };

  const expired = sources.filter(credentialRejected);
  if (expired.length > 0) return { kind: 'expired', source: names(expired) };
  const failed = sources.filter((s) => s.state === 'failed');
  if (failed.length > 0) return { kind: 'failed', source: names(failed) };
  const limited = sources.filter(rateLimited);
  if (limited.length > 0) return { kind: 'rate-limited', source: names(limited), retryIn: inWords(Math.min(...limited.map((s) => s.resumeAt ?? now)), now) };
  const partial = sources.filter((s) => s.state === 'partial');
  if (partial.length > 0) return { kind: 'partial', missing: `Some pull requests of ${names(partial)}` };
  // A first sync, with nothing cached yet: say what the empty list is waiting for. Later polls are the chip's to show.
  const first = sources.filter((s) => s.state === 'syncing' && s.lastGoodSyncAt === null);
  if (first.length > 0) return { kind: 'syncing', source: names(first) };
  return undefined;
}
