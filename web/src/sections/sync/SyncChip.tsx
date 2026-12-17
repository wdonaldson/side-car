import { useCallback, useEffect, useRef, useState } from 'react';
import { ApiError, type ApiClient, type SyncSourceStatus } from '@prdash/shared';
import { chipView } from './chip-state.js';
import { browserLive, isSyncStatusKey, type LiveSubscribe } from './live.js';
import './chip.css';

/** What the chip needs of the API client: the status and Sync now. */
export type SyncApi = Pick<ApiClient, 'syncStatus' | 'syncNow'>;

export interface SyncChipProps {
  api: SyncApi;
  /** Where "read again" comes from. Default: the service's live channel. Tests and stories pass their own. */
  live?: LiveSubscribe;
  now?: () => number;
  /** How often the time since the last sync is redrawn and the status read as a fallback, in ms. Default 30 s. */
  refreshMs?: number;
  /** How often the status is read while a click waits for its poll to finish, in ms. Default 1 s. */
  watchMs?: number;
}

const WATCH_LIMIT_MS = 120_000;

/**
 * The Synced chip (F01 US2, FR-011): in the top bar, how long ago every source last synced well, or what is wrong, and a click
 * runs a poll now. It reads `GET /sync/status` and again whenever the service says the status changed; a click on it never
 * posts anything to a platform. The worst source decides what it says, so one that is failing is not hidden by one that is fine.
 */
export function SyncChip({ api, live = browserLive, now = Date.now, refreshMs = 30_000, watchMs = 1000 }: SyncChipProps) {
  const [sources, setSources] = useState<readonly SyncSourceStatus[] | undefined>(undefined);
  const [tick, setTick] = useState(() => now());
  const [message, setMessage] = useState('');
  // A click waits for each source to show a newer good sync, or to say why it did not.
  const waiting = useRef<{ before: Map<string, number | null>; until: number } | undefined>(undefined);
  const [asked, setAsked] = useState(false);

  const read = useCallback(async () => {
    try {
      const next = (await api.syncStatus()).sources;
      setSources(next);
      setTick(now());
      const w = waiting.current;
      if (w !== undefined) {
        // A poll has answered when its source failed, paused, could not reach the platform (stale, with the reason), or has a newer good sync.
        const done = next.every((s) => s.state === 'failed' || s.state === 'partial' || (s.state === 'stale' && s.reason !== undefined) || (s.lastGoodSyncAt ?? 0) > (w.before.get(s.sourceId) ?? 0));
        if (done || now() > w.until) {
          waiting.current = undefined;
          setAsked(false);
        }
      }
    } catch {
      // Keep what is shown: the chip never replaces a good answer with a blank because one read failed.
    }
  }, [api, now]);

  useEffect(() => {
    void read();
    const off = live((keys) => {
      if (isSyncStatusKey(keys)) void read();
    });
    const timer = setInterval(() => void read(), refreshMs);
    return () => {
      off();
      clearInterval(timer);
    };
  }, [read, live, refreshMs]);

  useEffect(() => {
    if (!asked) return undefined;
    const timer = setInterval(() => void read(), watchMs);
    return () => clearInterval(timer);
  }, [asked, read, watchMs]);

  const click = useCallback(async () => {
    waiting.current = { before: new Map((sources ?? []).map((s) => [s.sourceId, s.lastGoodSyncAt])), until: now() + WATCH_LIMIT_MS };
    setAsked(true);
    setMessage('');
    try {
      await api.syncNow({});
      await read();
    } catch (e) {
      waiting.current = undefined;
      setAsked(false);
      setMessage(e instanceof ApiError ? `Could not start a sync: ${e.message}` : 'Could not start a sync.');
    }
  }, [api, read, sources, now]);

  if (sources === undefined || sources.length === 0) return null;
  const view = chipView(sources, tick);
  const syncing = view.state === 'syncing' || asked;
  const label = asked && view.state !== 'syncing' ? 'Syncing…' : view.label;
  return (
    <div className="sync-chip-wrap">
      <button
        type="button"
        className="sync-chip"
        data-state={syncing ? 'syncing' : view.state}
        aria-busy={syncing || undefined}
        title={view.lines.join('\n')}
        aria-describedby="sync-chip-detail"
        onClick={syncing ? undefined : () => void click()}
      >
        <span className="sync-chip__mark" aria-hidden="true" />
        <span className="sync-chip__text">{label}</span>
        <span className="sync-chip__action">{syncing ? '' : 'Sync now'}</span>
      </button>
      <ul id="sync-chip-detail" className="sync-visually-hidden">
        {view.lines.map((l) => (
          <li key={l}>{l}</li>
        ))}
      </ul>
      <p className="sync-visually-hidden" role="status" aria-live="polite">
        {message === '' ? label : message}
      </p>
    </div>
  );
}
