import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { ApiError, LIVE_KEY_CRITERIA, type QueueItem, type QueueResponse, type QueueViewId, type QueueViewInfo, type ScreenProps } from '@prdash/shared';
import { Button, CardList, ErrorState, LoadingRows, NoDataFor, SplitView, useLayoutMode, type NoDataFacts } from '../../ui/index.js';
import { OpenInSource, QueueCard } from './QueueCard.js';
import { QueueDetail } from './QueueDetail.js';
import type { LiveSubscribe } from '../sync/index.js';
import { keyFor } from './queue-keys.js';
import { countLabel, criterionHref, hasFilters, hiddenDraftsLine, readParams, toPlace, toQuery, type Params } from './queue-model.js';
import { useLoad } from './useLoad.js';
import './queue.css';

const NOTHING: QueueResponse = { view: 'mine', items: [], total: 0, views: [], all: 0, hiddenDrafts: 0 };

/** A service with no queue route (nothing is connected yet) is an empty queue, not a failure. */
function whenNotThere(e: unknown): QueueResponse {
  if (e instanceof ApiError && e.status === 404) return NOTHING;
  throw e;
}

/** A labelled select, at least a touch target tall. */
function Select({ label, value, onChange, options }: { label: string; value: string; onChange: (v: string) => void; options: readonly (readonly [string, string])[] }) {
  return (
    <label className="queue-field">
      <span>{label}</span>
      <select value={value} onChange={(e) => onChange(e.target.value)}>
        {options.map(([v, text]) => (
          <option key={v} value={v}>
            {text}
          </option>
        ))}
      </select>
    </label>
  );
}

/**
 * The Full queue (F02 US1 to US3, T011): views on the left, ranked cards in the middle, the chosen PR on the right.
 * Three resizable columns on a desktop, the details in a drawer on a tablet, one pane at a time on a phone. The
 * order, the score and its signals are the service's; this screen only shows them. The shell draws the header, the
 * Back link and the address; `j` and `k` move through the cards, `n` goes to the top of Waiting on me.
 */
export function QueueScreen({ api, place, go, replace, backTo, live, actions }: ScreenProps & { live?: LiveSubscribe; actions?: (item: QueueItem) => ReactNode }) {
  const mode = useLayoutMode();
  const f = readParams(place);
  const query = toQuery(f);
  const [load, retry, refresh] = useLoad<QueueResponse>(() => api.queue(query).catch(whenNotThere), [api, JSON.stringify(query)]);
  // The criteria changed (a view was edited, turned off or added): the views, their counts and the rows are read again in place (F17 T018).
  const refreshRef = useRef(refresh);
  refreshRef.current = refresh;
  useEffect(() => {
    if (live === undefined) return undefined;
    return live((keys) => {
      if (keys.includes(LIVE_KEY_CRITERIA)) refreshRef.current();
    });
  }, [live]);
  const data = load.state === 'ready' ? load.data : undefined;
  const items = data?.items ?? [];
  const views = data?.views ?? [];
  const current: QueueViewInfo | undefined = views.find((v) => v.id === f.view);
  const selected = items.find((i) => i.prKey === f.sel);
  const [drawer, setDrawer] = useState(f.sel !== '');
  const [viewsOpen, setViewsOpen] = useState(false);
  // On a phone choosing a PR is a new history entry, so the browser's Back returns to the list; closing undoes it.
  const pushed = useRef(false);

  const fRef = useRef<Params>(f);
  fRef.current = f;
  const withParams = useCallback((next: Partial<Params>) => toPlace(fRef.current, next), []);
  const change = (next: Partial<Params>) => replace(withParams({ sel: '', ...next }));
  const chooseView = (view: QueueViewId) => {
    setViewsOpen(false);
    setDrawer(false);
    replace(withParams({ view, sel: '' }));
  };
  const clear = () => replace({ tab: 'queue', params: f.view === 'mine' ? {} : { view: f.view } });
  const choose = (prKey: string) => {
    if (mode === 'narrow') {
      pushed.current = true;
      go(withParams({ sel: prKey }));
    } else {
      replace(withParams({ sel: prKey }));
      if (mode === 'medium') setDrawer(true);
    }
  };
  const select = (prKey: string) => {
    if (mode !== 'narrow') replace(withParams({ sel: prKey }));
  };
  const closeDetail = () => {
    setDrawer(false);
    // The entry before this one is the list when this screen pushed the details, and also after a round trip to Settings (the screen is
    // new then, but the entry still says it came from the queue): going back restores the list as it was, including its scroll.
    if (mode === 'narrow' && (pushed.current || backTo === 'Full queue')) {
      pushed.current = false;
      window.history.back();
    } else replace(withParams({ sel: '' }));
  };

  // From the "not in this view" message: drop the selection and put the keyboard back on the list.
  const backToList = () => {
    closeDetail();
    setTimeout(() => document.querySelector<HTMLElement>('[role="listbox"][aria-label="Pull requests"] [role="option"]')?.focus({ preventScroll: true }), 0);
  };

  // `n`: the top PR of Waiting on me, from any view (AC-F02-1.2).
  const next = useCallback(() => {
    api
      .queue({ view: 'mine', limit: '1' })
      .then((top) => {
        const first = top.items[0];
        if (first === undefined) return;
        if (mode === 'narrow') {
          pushed.current = true;
          go({ tab: 'queue', params: { sel: first.prKey } });
        } else {
          replace({ tab: 'queue', params: { sel: first.prKey } });
          if (mode === 'medium') setDrawer(true);
        }
      })
      .catch(() => undefined);
  }, [api, go, replace, mode]);
  // The keys come from the one table (`queue-keys.ts`): a listed key runs its action, a disabled one does nothing.
  // `j`, `k` and Enter belong to the list itself, and `/` and `?` to the shell.
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.defaultPrevented) return;
      const row = keyFor(e);
      if (row === undefined || row.disabled !== undefined) return;
      const t = e.target instanceof Element ? e.target : null;
      if (t !== null && t.closest('input, textarea, select, [contenteditable], [role="dialog"], [role="menu"], [role="textbox"], [role="combobox"]') !== null) return;
      if (row.action === 'next') next();
      else if (row.action === 'focus') go({ tab: 'focus', params: {} });
      else if (row.action === 'health') go({ tab: 'health', params: {} });
      else return;
      e.preventDefault();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [next, go]);

  const groups = useMemo(() => (['My queue', 'Attention', 'Sources'] as const).map((group) => ({ group, views: views.filter((v) => v.group === group) })).filter((g) => g.views.length > 0), [views]);

  // Nothing waits at all: the screen says why (no source, still reading, a source that is not delivering, or really nothing) through the
  // one component, with no columns to resize. A draft hidden by the setting is still said.
  if (data !== undefined && data.all === 0) {
    return (
      <>
        <NoDataFor view="queue" facts={{ total: 0 }} />
        {data.hiddenDrafts > 0 ? <p className="queue-muted">{hiddenDraftsLine(data.hiddenDrafts)}</p> : null}
      </>
    );
  }

  // What only this view knows about why it is empty: filters that hid rows of the view, or the view itself having none.
  const emptyFacts: NoDataFacts = (() => {
    const hidden = current?.count ?? 0;
    const filters = [f.q === '' ? '' : `"${f.q}"`, f.source === '' ? '' : `Source: ${f.source === 'github' ? 'GitHub' : 'Azure DevOps'}`, f.risk === '' ? '' : `Risk: ${f.risk}`, f.who === '' ? '' : `Author: ${f.who}`].filter((x) => x !== '').join(', ');
    if (hasFilters(f) && hidden > 0) return { total: hidden, filteredOut: hidden, filters };
    return { total: 0, viewLabel: current?.label ?? 'this view', viewHint: current?.hint ?? '', ...(f.view === 'all' ? {} : { showAll: data?.all ?? null }) };
  })();

  const left = (
    <nav className="queue-views" aria-label="Queue views">
      {views.length === 0 ? <LoadingRows count={5} label="Loading views" /> : null}
      {groups.map(({ group, views: inGroup }) => (
        <div key={group} role="group" aria-label={group} className="queue-views__group">
          <span className="queue-views__label" aria-hidden="true">
            {group}
          </span>
          {inGroup.map((v) => (
            <button key={v.id} type="button" className="queue-view" aria-current={v.id === f.view ? 'true' : undefined} onClick={() => chooseView(v.id)}>
              <span>{v.label}</span>
              <span className="queue-view__count">{v.count}</span>
            </button>
          ))}
        </div>
      ))}
      {views.length === 0 ? null : (
        <div role="group" aria-label="Closed" className="queue-views__group">
          <span className="queue-views__label" aria-hidden="true">
            Closed
          </span>
          <button type="button" className="queue-view" onClick={() => go({ tab: 'history', params: {} })}>
            <span>History</span>
          </button>
        </div>
      )}
    </nav>
  );

  const middle = (
    <div className="queue-middle">
      <div className="queue-toolbar">
        {mode === 'narrow' ? (
          <Button onClick={() => setViewsOpen(true)} aria-expanded={viewsOpen}>
            Views: {current?.label ?? 'Waiting on me'}
          </Button>
        ) : null}
        <span className="queue-toolbar__spacer" />
        <Button variant="primary" onClick={next}>
          Next PR <kbd>n</kbd>
        </Button>
      </div>
      <p className="queue-view-name">
        <strong>{current?.label ?? ''}</strong>{' '}
        <span className="queue-count" data-testid="queue-count">
          {data === undefined ? '' : countLabel(data.total, current?.count ?? data.total)}
        </span>
        {current === undefined ? null : (
          <>
            {' '}
            <a className="queue-criterion" href={criterionHref(current.criterionId)} aria-label={`${current.label}, criterion version ${String(current.version)}: how this view is decided`}>
              Criterion version {current.version}
            </a>
          </>
        )}
      </p>
      {current === undefined ? null : <p className="queue-muted">{current.hint}</p>}
      {data !== undefined && data.hiddenDrafts > 0 ? (
        <p className="queue-muted" data-testid="queue-hidden-drafts">
          {hiddenDraftsLine(data.hiddenDrafts)}
        </p>
      ) : null}
      <form className="queue-filters" role="search" aria-label="Filter the queue" onSubmit={(e) => e.preventDefault()}>
        <Select label="Source" value={f.source} onChange={(v) => change({ source: v })} options={[['', 'Any'], ['github', 'GitHub'], ['ado', 'Azure DevOps']]} />
        <Select label="Risk" value={f.risk} onChange={(v) => change({ risk: v })} options={[['', 'Any'], ['high', 'High'], ['medium', 'Medium'], ['low', 'Low']]} />
        <Select label="Author" value={f.who} onChange={(v) => change({ who: v })} options={[['', 'Any'], ['human', 'Human'], ['agent', 'Agent']]} />
        {hasFilters(f) ? (
          <Button onClick={clear} icon="close">
            Clear filters
          </Button>
        ) : null}
      </form>
      {load.state === 'failed' ? (
        <ErrorState title="Could not load the queue" hint={`${load.message} Nothing was changed.`}>
          <Button variant="primary" onClick={retry}>
            Try again
          </Button>
        </ErrorState>
      ) : (
        <CardList<QueueItem>
          label="Pull requests"
          items={items}
          loading={load.state === 'loading'}
          loadingCount={4}
          getKey={(i) => i.prKey}
          selectedKey={f.sel === '' ? null : f.sel}
          onSelect={select}
          onActivate={choose}
          renderCard={(i) => <QueueCard item={i} />}
          renderAside={(i) => <OpenInSource item={i} tabbable={false} />}
          globalKeys={mode !== 'narrow'}
          empty={<NoDataFor view="queue" facts={emptyFacts} onClearFilters={clear} onShowAll={() => chooseView('all')} />}
        />
      )}
    </div>
  );

  const right = <QueueDetail item={selected} missing={f.sel !== '' && selected === undefined && data !== undefined} mode={mode} onClose={closeDetail} onBackToList={backToList} onShowAll={f.view === 'all' ? undefined : () => chooseView('all')} actions={actions} />;
  return (
    <SplitView
      layoutId="queue"
      left={left}
      leftLabel="Queue views"
      middle={middle}
      middleLabel="Pull requests"
      right={right}
      rightLabel="Selected pull request"
      activePane={viewsOpen ? 'left' : f.sel !== '' ? 'right' : 'middle'}
      drawerOpen={drawer && f.sel !== ''}
      onDrawerOpenChange={(o) => !o && closeDetail()}
    />
  );
}

