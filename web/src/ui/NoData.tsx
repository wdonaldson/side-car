import { Button } from './Button.js';
import { EmptyState, ErrorState, LoadingRows } from './states.js';
import { noDataWords, type NoDataAction, type NoDataActionId, type NoDataFacts, type NoDataView, type DataStateRead } from './no-data.js';

export interface NoDataProps {
  /** What `useDataState` gives. */
  read: DataStateRead;
  view: NoDataView;
  /** What only this view knows (rows hidden by its filters, open PRs it saw, history days). */
  facts?: NoDataFacts;
  /** The app's clock, for "try again at 14:05". Default: the browser's. */
  now?: () => number;
  /** Sample data is on: the real data state does not apply. */
  sample?: boolean;
  /** Offer "Try with sample data" when there is no source. Only the shell sets this. */
  canSample?: boolean;
  /** Do what a button says: the screen or the shell knows how (open Settings, clear the filters, sync now). */
  onAction: (id: NoDataActionId) => void;
}

/**
 * The one component that says why a screen has nothing to show, and what to do about it (F18 story 8, AC-F18-8.7): every screen that can
 * be empty calls this instead of writing its own sentence. Loading rows until the state is known, an alert with Try again when it could
 * not be read, otherwise an empty state with a title, one line and at most one action (and, with no source, the sample-data offer).
 */
export function NoData({ read, view, facts = {}, now = Date.now, sample = false, canSample = false, onAction }: NoDataProps) {
  const w = noDataWords({ read, view, facts, now: now(), sample, canSample });
  const button = (a: NoDataAction | undefined, variant?: 'primary') => (a === undefined ? null : <Button key={a.id} {...(variant === undefined ? {} : { variant })} onClick={() => onAction(a.id)}>{a.label}</Button>);
  if (w.kind === 'loading') return <LoadingRows count={2} label="Reading why this is empty" />;
  if (w.kind === 'failed') {
    return (
      <ErrorState tone="warning" title={w.title} {...(w.hint === undefined ? {} : { hint: w.hint })}>
        {button(w.action, 'primary')}
      </ErrorState>
    );
  }
  return (
    <div data-no-data={w.kind}>
      <EmptyState title={w.title} {...(w.hint === undefined ? {} : { hint: w.hint })}>
        {button(w.action, 'primary')}
        {button(w.secondary)}
      </EmptyState>
    </div>
  );
}
