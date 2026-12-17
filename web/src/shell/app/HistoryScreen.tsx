import { useCallback, useEffect, useRef, useState, type Ref } from 'react';
import { ApiError, type ApiClient, type HistoryDetail, type HistoryEntry, type HistoryQuery, type HistoryResponse } from '@prdash/shared';
import { Button } from '../../ui/index.js';
import { CardList } from '../../ui/index.js';
import { EmptyState, ErrorState, LoadingRows } from '../../ui/index.js';
import { useLayoutMode } from '../../ui/index.js';
import { SplitView } from '../../ui/index.js';
import { Tag } from '../../ui/index.js';
import { ago, formatDay, safeHref, SOURCE_NAME, stateName } from './format.js';
import { closedRange } from './history-range.js';
import type { Place } from './routes.js';


/**
 * The filters live in the address: `#tab=history&outcome=merged&source=ado&repo=...&days=30&q=billing&sel=<pr key>`. `days` is a
 * preset (7, 30, 90) or `range`, which adds `from` and `to` as `YYYY-MM-DD` (T037, decision 15).
 */
interface Filters {
  outcome: string;
  source: string;
  repo: string;
  days: string;
  from: string;
  to: string;
  q: string;
}
const readFilters = (p: Place): Filters => ({ outcome: p.params['outcome'] ?? '', source: p.params['source'] ?? '', repo: p.params['repo'] ?? '', days: p.params['days'] ?? '', from: p.params['from'] ?? '', to: p.params['to'] ?? '', q: p.params['q'] ?? '' });
const isActive = (f: Filters): boolean => Object.values(f).some((v) => v !== '');

function toQuery(f: Filters, now: number): HistoryQuery {
  const range = closedRange(f, now);
  return {
    ...(f.outcome === 'merged' || f.outcome === 'closed' ? { outcome: f.outcome } : {}),
    ...(f.source === 'github' || f.source === 'ado' ? { source: f.source } : {}),
    ...(f.repo === '' ? {} : { repo: f.repo }),
    ...('error' in range ? {} : range),
    ...(f.q.trim() === '' ? {} : { q: f.q.trim() }),
    limit: '200',
  };
}

type Load<T> = { state: 'loading' } | { state: 'ready'; data: T } | { state: 'failed'; message: string; code: string };

function useLoad<T>(load: () => Promise<T>, deps: readonly unknown[]): [Load<T>, () => void] {
  const [state, setState] = useState<Load<T>>({ state: 'loading' });
  const [attempt, setAttempt] = useState(0);
  useEffect(() => {
    let current = true;
    setState((s) => (s.state === 'ready' ? s : { state: 'loading' }));
    load().then(
      (data) => current && setState({ state: 'ready', data }),
      (e: unknown) => current && setState({ state: 'failed', code: e instanceof ApiError ? e.code : 'error', message: e instanceof ApiError ? e.message : 'The service did not answer.' }),
    );
    return () => {
      current = false;
    };
    // `load` is rebuilt every render; the caller names what it depends on.
  }, [...deps, attempt]);
  return [state, () => setAttempt((n) => n + 1)];
}

const NOTHING: HistoryResponse = { entries: [], total: 0, repos: [], all: 0 };

export interface HistoryScreenProps {
  api: ApiClient;
  place: Place;
  go: (place: Place, options?: { replace?: boolean }) => void;
  back: () => void;
  backTo: string | null;
  titleRef: Ref<HTMLHeadingElement>;
}

/**
 * History (F02 US7): closed PRs the user took part in through the app. A list with filters (outcome, source, repo, date,
 * title search) in the middle pane and the chosen PR, read-only, in the right pane: side by side on a desktop, a drawer
 * on a tablet, a page of its own on a phone. The data is read from `GET /history`; History never touches a platform.
 */
export function HistoryScreen({ api, place, go, back, backTo, titleRef }: HistoryScreenProps) {
  const mode = useLayoutMode();
  const filters = readFilters(place);
  const sel = place.params['sel'] ?? '';
  const [now] = useState(() => Date.now());
  const key = JSON.stringify(filters);
  const rangeError = (() => {
    const r = closedRange(filters, now);
    return 'error' in r ? r.error : '';
  })();
  // A range that cannot be asked for (from after to, or not a date) asks for nothing: no request, and the list says why.
  const [list, retry] = useLoad<HistoryResponse>(() => (rangeError === '' ? api.history(toQuery(filters, Date.now())) : Promise.resolve(NOTHING)), [api, key]);
  // Choices for the repo filter come from the unfiltered answer, so they do not shrink while filtering (or while the range is wrong).
  const lastRepos = useRef<string[]>([]);
  if (list.state === 'ready' && rangeError === '') lastRepos.current = list.data.repos;
  const repos = lastRepos.current;

  const withParams = useCallback(
    (next: Partial<Filters> & { sel?: string }): Place => {
      const merged = { ...filters, sel, ...next };
      return { tab: 'history', params: Object.fromEntries(Object.entries(merged).filter(([, v]) => v !== '')) };
    },
    [key, sel],
  );
  // A preset and a custom range are one choice: picking a preset drops the dates, picking the range starts it empty.
  const setFilter = (name: keyof Filters, value: string) => go(withParams({ [name]: value, ...(name === 'days' && value !== 'range' ? { from: '', to: '' } : {}), sel: '' }), { replace: true });
  const clear = () => go({ tab: 'history', params: {} }, { replace: true });
  const open = (prKey: string) => go(withParams({ sel: prKey }), { replace: mode !== 'narrow' });
  const closeDetail = () => (backTo === 'History' ? back() : go(withParams({ sel: '' }), { replace: true }));

  const [text, setText] = useState(filters.q);
  useEffect(() => setText(filters.q), [filters.q]);
  useEffect(() => {
    if (text === filters.q) return;
    const t = setTimeout(() => setFilter('q', text), 250);
    return () => clearTimeout(t);
  }, [text]);

  const middle = (
    <div className="app-history">
      <div className="app-screen__head">
        <h1 className="app-screen__title" tabIndex={-1} ref={titleRef}>
          History
        </h1>
      </div>
      <form
        className="app-filters"
        role="search"
        aria-label="Filter History"
        onSubmit={(e) => {
          e.preventDefault();
          setFilter('q', text);
        }}
      >
        <label className="app-field app-field--wide">
          <span>Search titles</span>
          <input type="search" value={text} onChange={(e) => setText(e.target.value)} autoComplete="off" />
        </label>
        <Select label="Outcome" value={filters.outcome} onChange={(v) => setFilter('outcome', v)} options={[['', 'Any'], ['merged', 'Merged or completed'], ['closed', 'Closed or abandoned']]} />
        <Select label="Source" value={filters.source} onChange={(v) => setFilter('source', v)} options={[['', 'Any'], ['github', 'GitHub'], ['ado', 'Azure DevOps']]} />
        <Select label="Repo" value={filters.repo} onChange={(v) => setFilter('repo', v)} options={[['', 'Any'], ...repos.map((r): [string, string] => [r, r]), ...(filters.repo !== '' && !repos.includes(filters.repo) ? [[filters.repo, filters.repo] as [string, string]] : [])]} />
        <Select label="Closed" value={filters.days} onChange={(v) => setFilter('days', v)} options={[['', 'Any time'], ['7', 'Last 7 days'], ['30', 'Last 30 days'], ['90', 'Last 90 days'], ['range', 'Custom range']]} />
        {filters.days === 'range' ? (
          <>
            <DateField label="From" value={filters.from} invalid={rangeError !== ''} describedBy="history-range-error" onChange={(v) => setFilter('from', v)} />
            <DateField label="To" value={filters.to} invalid={rangeError !== ''} describedBy="history-range-error" onChange={(v) => setFilter('to', v)} />
            {rangeError === '' ? null : (
              <p className="app-field__error" id="history-range-error" role="alert">
                {rangeError}
              </p>
            )}
          </>
        ) : null}
        {isActive(filters) ? (
          <Button onClick={clear} icon="close">
            Clear filters
          </Button>
        ) : null}
      </form>
      {rangeError !== '' ? null : list.state === 'loading' ? (
        <LoadingRows count={4} label="Loading History" />
      ) : list.state === 'failed' ? (
        <ErrorState title="Could not load History" hint={`${list.message} Nothing was changed.`}>
          <Button variant="primary" onClick={retry}>
            Try again
          </Button>
        </ErrorState>
      ) : (
        <>
          <p className="app-count" role="status">
            {list.data.total === list.data.all ? `${list.data.all} closed ${list.data.all === 1 ? 'PR' : 'PRs'}` : `${list.data.total} of ${list.data.all} closed PRs`}
          </p>
          <CardList<HistoryEntry>
            label="Closed pull requests"
            items={list.data.entries}
            getKey={(e) => e.prKey}
            {...(mode === 'narrow' ? {} : { selectedKey: sel === '' ? null : sel, onSelect: (k: string) => open(k) })}
            onActivate={(k) => open(k)}
            renderCard={(e) => <HistoryCard entry={e} now={now} />}
            globalKeys={mode !== 'narrow'}
            empty={
              list.data.all === 0 ? (
                <EmptyState title="History is empty so far" hint="History fills as you work on PRs. A closed PR you reviewed, commented on or acted on through this app appears here, with what you did." />
              ) : (
                <EmptyState title="No closed PRs match these filters" hint={describeFilters(filters)}>
                  <Button onClick={clear}>Clear filters</Button>
                </EmptyState>
              )
            }
          />
        </>
      )}
    </div>
  );

  const right = <HistoryDetailView api={api} prKey={sel} mode={mode} onClose={closeDetail} />;
  return (
    <SplitView
      layoutId="history"
      middle={middle}
      middleLabel="Closed pull requests"
      right={right}
      rightLabel="Closed pull request"
      activePane={sel !== '' ? 'right' : 'middle'}
      drawerOpen={sel !== ''}
      onDrawerOpenChange={(o) => !o && closeDetail()}
    />
  );
}

function describeFilters(f: Filters): string {
  const parts = [
    f.q.trim() === '' ? '' : `title contains "${f.q.trim()}"`,
    f.outcome === 'merged' ? 'merged or completed' : f.outcome === 'closed' ? 'closed or abandoned' : '',
    f.source === '' ? '' : `on ${SOURCE_NAME[f.source] ?? f.source}`,
    f.repo === '' ? '' : `in ${f.repo}`,
    f.days === 'range' ? rangeWords(f) : f.days === '' ? '' : `closed in the last ${f.days} days`,
  ].filter(Boolean);
  return `Nothing in History is ${parts.join(', ')}. Clear a filter to see more.`;
}

function rangeWords(f: Filters): string {
  if (f.from !== '' && f.to !== '') return f.from === f.to ? `closed on ${f.from}` : `closed from ${f.from} to ${f.to}`;
  if (f.from !== '') return `closed on or after ${f.from}`;
  if (f.to !== '') return `closed on or before ${f.to}`;
  return '';
}

function DateField({ label, value, invalid, describedBy, onChange }: { label: string; value: string; invalid: boolean; describedBy: string; onChange: (v: string) => void }) {
  return (
    <label className="app-field">
      <span>{label}</span>
      <input type="date" value={value} onChange={(e) => onChange(e.target.value)} aria-invalid={invalid || undefined} {...(invalid ? { 'aria-describedby': describedBy } : {})} />
    </label>
  );
}

function Select({ label, value, onChange, options }: { label: string; value: string; onChange: (v: string) => void; options: readonly (readonly [string, string])[] }) {
  return (
    <label className="app-field">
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

function OutcomeTag({ entry }: { entry: HistoryEntry }) {
  return entry.outcome === 'merged' ? (
    <Tag tone="success" icon="check">
      {stateName(entry.finalState)}
    </Tag>
  ) : (
    <Tag icon="close">{stateName(entry.finalState)}</Tag>
  );
}

function HistoryCard({ entry, now }: { entry: HistoryEntry; now: number }) {
  return (
    <div className="app-hcard">
      <span className="app-hcard__title">{entry.title}</span>
      <span className="app-hcard__meta">
        <span>
          {entry.repo} #{entry.number}
        </span>
        <span>{entry.author}</span>
        <span>Closed {ago(entry.closedAt, now)}</span>
      </span>
      <span className="app-hcard__tags">
        <OutcomeTag entry={entry} />
        <Tag>{SOURCE_NAME[entry.source] ?? entry.source}</Tag>
      </span>
      <span className="app-hcard__did">You: {entry.interactions.map((i) => i.summary).join(', ')}</span>
    </div>
  );
}

function HistoryDetailView({ api, prKey, mode, onClose }: { api: ApiClient; prKey: string; mode: string; onClose: () => void }) {
  const title = useRef<HTMLHeadingElement>(null);
  const [detail, retry] = useLoad<HistoryDetail | null>(() => (prKey === '' ? Promise.resolve(null) : api.historyEntry({ pr: prKey })), [api, prKey]);
  useEffect(() => {
    if (mode === 'narrow' && detail.state === 'ready' && detail.data !== null) title.current?.focus({ preventScroll: true });
  }, [mode, detail]);

  if (prKey === '') {
    return (
      <div className="app-detail">
        <EmptyState title="Select a closed PR" hint="You will see what you did, your comments and votes, and the AI findings, as they were when it closed." />
      </div>
    );
  }
  const close = (
    <Button icon="back" onClick={onClose}>
      Back to History
    </Button>
  );
  if (detail.state === 'loading') {
    return (
      <div className="app-detail">
        {mode === 'narrow' ? close : null}
        <LoadingRows count={3} label="Loading the pull request" />
      </div>
    );
  }
  if (detail.state === 'failed') {
    const gone = detail.code === 'not-in-history';
    return (
      <div className="app-detail">
        {mode === 'narrow' ? close : null}
        <ErrorState tone={gone ? 'warning' : 'error'} title={gone ? 'This PR is no longer in History' : 'Could not open this PR'} hint={gone ? 'It was reopened on the platform, or it is past the retention period.' : `${detail.message} Nothing was changed.`}>
          {gone ? <Button onClick={onClose}>Back to History</Button> : <Button variant="primary" onClick={retry}>Try again</Button>}
        </ErrorState>
      </div>
    );
  }
  const d = detail.data;
  if (d === null) return null;
  // Under the page heading (the PR title) on a phone, under the PR's sub-heading beside the list: no level is skipped.
  const Section = mode === 'narrow' ? 'h2' : 'h3';
  const { entry } = d;
  const href = safeHref(entry.url);
  return (
    <article className="app-detail" aria-labelledby="history-detail-title">
      {mode === 'narrow' ? close : null}
      <div className="app-banner" role="note">
        <Tag icon="info">Closed: read-only</Tag>
        <span>This is the PR as it was when it closed. Nothing here can be changed, and nothing is sent to {SOURCE_NAME[entry.source] ?? entry.source}.</span>
      </div>
      {/* On a phone the PR is the page, so its title is the page heading; beside the list it is a sub-heading. */}
      {mode === 'narrow' ? (
        <h1 id="history-detail-title" tabIndex={-1} ref={title} className="app-detail__title">
          {entry.title}
        </h1>
      ) : (
        <h2 id="history-detail-title" tabIndex={-1} ref={title} className="app-detail__title">
          {entry.title}
        </h2>
      )}
      <p className="app-detail__meta">
        {entry.repo} #{entry.number} by {entry.author}. <OutcomeTag entry={entry} /> <span>{formatDay(entry.closedAt)}</span> on {SOURCE_NAME[entry.source] ?? entry.source}.
      </p>
      {href === undefined ? null : (
        <p>
          <a href={href} target="_blank" rel="noopener noreferrer">
            Open on {SOURCE_NAME[entry.source] ?? entry.source} (opens in a new tab)
          </a>
        </p>
      )}
      <section aria-labelledby="h-did">
        <Section id="h-did">What you did</Section>
        <ul>
          {entry.interactions.map((i) => (
            <li key={i.kind}>
              {i.summary} <span className="app-muted">({formatDay(i.at)})</span>
            </li>
          ))}
        </ul>
      </section>
      <section aria-labelledby="h-comments">
        <Section id="h-comments">Your comments</Section>
        {d.comments.length === 0 ? (
          <p>You left no comments.</p>
        ) : (
          <ul className="app-quotes">
            {d.comments.map((c) => (
              <li key={c.id}>
                {c.path === undefined ? null : (
                  <span className="app-muted app-path">
                    {c.path}
                    {c.line === undefined ? '' : `:${c.line}`}
                  </span>
                )}
                <p>{c.body}</p>
                <span className="app-muted">{formatDay(c.at)}</span>
              </li>
            ))}
          </ul>
        )}
      </section>
      <section aria-labelledby="h-votes">
        <Section id="h-votes">Your votes</Section>
        {d.votes.length === 0 ? (
          <p>You did not vote.</p>
        ) : (
          <ul>
            {d.votes.map((v) => (
              <li key={`${v.at}-${v.vote}`}>
                {v.vote === 'approved' ? 'Approved' : v.vote === 'requested-changes' ? 'Requested changes' : v.vote === 'rejected' ? 'Rejected' : 'Commented'} <span className="app-muted">({formatDay(v.at)})</span>
              </li>
            ))}
          </ul>
        )}
      </section>
      <section aria-labelledby="h-ai">
        <Section id="h-ai">AI findings, as they were</Section>
        <p>
          {d.ai.state === 'findings'
            ? `The AI review raised ${d.findings.length} ${d.findings.length === 1 ? 'finding' : 'findings'}. AI is advisory: a person reads the change.`
            : d.ai.state === 'none'
              ? 'The AI review raised no findings. That is not approval: a person reads the change.'
              : d.ai.state === 'skipped'
                ? `AI review skipped${d.ai.reason === undefined ? '' : `: ${d.ai.reason}`}.`
                : 'No AI review was run on this PR.'}
        </p>
        {d.findings.length === 0 ? null : (
          <ul className="app-quotes">
            {d.findings.map((f) => (
              <li key={f.id}>
                <Tag tone={f.severity === 'high' ? 'danger' : f.severity === 'medium' ? 'warning' : 'neutral'} icon={f.severity === 'low' ? 'info' : 'alert'}>
                  {f.severity === 'high' ? 'High' : f.severity === 'medium' ? 'Medium' : 'Low'}
                </Tag>
                <strong> {f.title}</strong>
                <p>{f.detail}</p>
                {f.path === undefined ? null : (
                  <span className="app-muted app-path">
                    {f.path}
                    {f.line === undefined ? '' : `:${f.line}`}
                  </span>
                )}
              </li>
            ))}
          </ul>
        )}
      </section>
    </article>
  );
}
