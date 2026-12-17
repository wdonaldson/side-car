import { useId, useState } from 'react';
import { ApiError, type ApiClient } from '@prdash/shared';
import { Button, ErrorState, LoadingRows, Toggle } from '../../ui/index.js';
import { useLoad } from './useLoad.js';
import './queue.css';

/** What the panel needs of the API client: the two queue settings routes. */
export type QueuePanelApi = Pick<ApiClient, 'queueSettings' | 'setQueueSettings'>;

const messageOf = (e: unknown): string => (e instanceof ApiError ? e.message : 'The service did not answer. Nothing was changed.');

/**
 * Settings → Queue: the one switch the queue has so far, "Show draft PRs" (AC-F02-1.5). Off by default: a draft is between
 * the person who opened it and their CI, so it asks nothing of the team yet. The change takes effect at once, and a failed
 * save leaves the switch where it was and says so.
 */
export function QueuePanel({ api }: { api: QueuePanelApi }) {
  const headingId = useId();
  const [load, retry] = useLoad(() => api.queueSettings(), [api]);
  const [saved, setSaved] = useState<boolean | undefined>(undefined);
  const [problem, setProblem] = useState<string | undefined>(undefined);
  const [status, setStatus] = useState('');

  const change = async (next: boolean) => {
    setProblem(undefined);
    try {
      const answer = await api.setQueueSettings({ showDrafts: next });
      setSaved(answer.showDrafts);
      setStatus(answer.showDrafts ? 'Draft PRs are now listed in the queue.' : 'Draft PRs are now hidden from the queue.');
    } catch (e) {
      setProblem(messageOf(e));
    }
  };

  return (
    <section className="queue-panel" aria-labelledby={headingId}>
      <h2 id={headingId}>Queue</h2>
      {load.state === 'loading' ? (
        <LoadingRows count={1} label="Loading queue settings" />
      ) : load.state === 'failed' ? (
        <ErrorState title="Could not load the queue settings" hint={`${load.message} Nothing was changed.`}>
          <Button variant="primary" onClick={retry}>
            Try again
          </Button>
        </ErrorState>
      ) : (
        <>
          <Toggle
            label="Show draft PRs"
            checked={saved ?? load.data.showDrafts}
            onChange={(next) => void change(next)}
            hint="Off: no view, count, search result or Next PR includes a draft, and the queue says how many are hidden. On: drafts are listed with a Draft label and are never in Ready to merge or the low-risk fast path. A draft joins the queue at the next sync after it is marked ready."
          />
          {problem === undefined ? null : (
            <p className="queue-panel__error" role="alert">
              {problem}
            </p>
          )}
          <p className="ui-visually-hidden" role="status">
            {status}
          </p>
        </>
      )}
    </section>
  );
}
