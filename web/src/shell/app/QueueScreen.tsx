import { useCallback, useEffect, useRef, useState, type Ref } from 'react';
import { ApiError, type ApiClient, type QueueAi, type QueueItem, type QueueQuery, type QueueResponse, type QueueViewId, type QueueViewInfo } from '@prdash/shared';
import { Button } from '../Button.js';
import { CardList } from '../CardList.js';
import { Icon } from '../Icon.js';
import { SplitView } from '../SplitView.js';
import { EmptyState, ErrorState, LoadingRows } from '../states.js';
import { Tag } from '../Tag.js';
import { useLayoutMode } from '../layout-mode.js';
import { Select } from './fields.js';
import { safeHref, SOURCE_NAME } from './format.js';
import { TAB_LABEL, type Place } from './routes.js';
import { useLoad } from './useLoad.js';

const VIEW_IDS: readonly string[] = ['mine', 'raised', 'convo', 'team', 'authored', 'fast', 'stale', 'unowned', 'big', 'ready', 'gh', 'ado', 'agent', 'all'];
const NOTHING: QueueResponse = { view: 'mine', items: [], total: 0, views: [], all: 0 };

/** A service with no queue route (nothing is connected yet) is an empty queue, not a failure. */
function whenNotThere(e: unknown): QueueResponse {
  if (e instanceof ApiError && e.status === 404) return NOTHING;
  throw e;
}

/** The places of the queue: `#tab=queue&view=stale&q=billing&source=ado&risk=high&who=agent&sel=<pr key>`. */
interface Params {
  view: QueueViewId;
  q: string;
  source: string;
  risk: string;
  who: string;
  sel: string;
}
function readParams(p: Place): Params {
  const q = p.params['q'] ?? '';
  const v = p.params['view'] ?? '';
  // A search looks everywhere: a match outside "Waiting on me" would otherwise be missed.
  const view = (VIEW_IDS.includes(v) ? v : q === '' ? 'mine' : 'all') as QueueViewId;
  return { view, q, source: p.params['source'] ?? '', risk: p.params['risk'] ?? '', who: p.params['who'] ?? '', sel: p.params['sel'] ?? '' };
}
const hasFilters = (f: Params): boolean => f.q !== '' || f.source !== '' || f.risk !== '' || f.who !== '';

function toQuery(f: Params): QueueQuery {
  return {
    view: f.view,
    ...(f.q.trim() === '' ? {} : { q: f.q.trim() }),
    ...(f.source === 'github' || f.source === 'ado' ? { source: f.source } : {}),
    ...(f.risk === 'high' || f.risk === 'medium' || f.risk === 'low' ? { risk: f.risk } : {}),
    ...(f.who === 'human' || f.who === 'agent' ? { author: f.who } : {}),
    limit: '500',
  };
}

const RISK_NAME = { high: 'High', medium: 'Medium', low: 'Low' } as const;
const RISK_TONE = { high: 'danger', medium: 'warning', low: 'neutral' } as const;
const hours = (h: number): string => (h >= 48 ? `${Math.round(h / 24)}d` : `${Math.round(h)}h`);
const lines = (n: number): string => n.toLocaleString('en-US');

function authorLabel(a: QueueItem['author']): { name: string; note: string } {
  if (a.kind === 'human') return { name: a.name, note: 'human' };
  return { name: a.agent, note: a.directedBy === undefined ? 'agent, no owner' : `agent, directed by ${a.directedBy}` };
}

/** The AI state in words: always one of findings, none, not run, skipped with its reason. None is not approval. */
export function aiLine(ai: QueueAi): string {
  if (ai.state === 'findings') {
    const parts = [ai.high > 0 ? `${ai.high} high` : '', ai.medium > 0 ? `${ai.medium} medium` : '', ai.low > 0 ? `${ai.low} low` : ''].filter(Boolean);
    return `AI: ${parts.length === 0 ? 'findings' : parts.join(', ')}`;
  }
  if (ai.state === 'none') return 'AI: no findings';
  if (ai.state === 'not-run') return 'AI: not run';
  return 'AI: skipped';
}

export interface QueueScreenProps {
  api: ApiClient;
  place: Place;
  go: (place: Place, options?: { replace?: boolean }) => void;
  back: () => void;
  backTo: string | null;
  titleRef: Ref<HTMLHeadingElement>;
}

/**
 * The Full queue (F02 US1 to US3): views on the left, ranked cards in the middle, the chosen PR on the right, side by
 * side with draggable columns on a desktop, a drawer on a tablet, one pane at a time on a phone. The order, the score
 * and its signals are the service's; this screen only shows them. `j`/`k` move, `n` jumps to the top of Waiting on me.
 */
export function QueueScreen({ api, place, go, back, backTo, titleRef }: QueueScreenProps) {
  const mode = useLayoutMode();
  const f = readParams(place);
  const key = JSON.stringify(f);
  const query = toQuery(f);
  const [load, retry] = useLoad<QueueResponse>(() => api.queue(query).catch(whenNotThere), [api, JSON.stringify(query)]);
  const data = load.state === 'ready' ? load.data : undefined;
  const items = data?.items ?? [];
  const views = data?.views ?? [];
  const current: QueueViewInfo | undefined = views.find((v) => v.id === f.view);
  const selected = items.find((i) => i.prKey === f.sel);
  const [drawer, setDrawer] = useState(f.sel !== '');
  const [viewsOpen, setViewsOpen] = useState(false);

  const withParams = useCallback(
    (next: Partial<Params>): Place => {
      const merged = { ...f, ...next };
      // The view is in the address only when it is not the one the address would give anyway.
      const params = Object.fromEntries(Object.entries(merged).filter(([k, v]) => v !== '' && !(k === 'view' && v === (merged.q === '' ? 'mine' : 'all'))));
      return { tab: 'queue', params };
    },
    [key],
  );
  const change = (next: Partial<Params>) => go(withParams({ sel: '', ...next }), { replace: true });
  const chooseView = (view: QueueViewId) => {
    setViewsOpen(false);
    setDrawer(false);
    go(withParams({ view, sel: '' }), { replace: true });
  };
  const clear = () => go({ tab: 'queue', params: f.view === 'mine' ? {} : { view: f.view } }, { replace: true });
  const choose = (prKey: string) => {
    if (mode === 'narrow') go(withParams({ sel: prKey }));
    else {
      go(withParams({ sel: prKey }), { replace: true });
      if (mode === 'medium') setDrawer(true);
    }
  };
  const select = (prKey: string) => {
    if (mode !== 'narrow') go(withParams({ sel: prKey }), { replace: true });
  };
  const closeDetail = () => {
    setDrawer(false);
    if (mode === 'narrow' && backTo === TAB_LABEL.queue) back();
    else go(withParams({ sel: '' }), { replace: true });
  };

  // `n`: the top PR of Waiting on me, from any view (AC-F02-1.2).
  const next = useCallback(() => {
    api
      .queue({ view: 'mine', limit: '1' })
      .then((top) => {
        const first = top.items[0];
        if (first === undefined) return;
        go({ tab: 'queue', params: { sel: first.prKey } }, { replace: mode !== 'narrow' });
        if (mode === 'medium') setDrawer(true);
      })
      .catch(() => undefined);
  }, [api, go, mode]);
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== 'n' || e.defaultPrevented || e.ctrlKey || e.metaKey || e.altKey) return;
      const t = e.target instanceof Element ? e.target : null;
      if (t !== null && t.closest('input, textarea, select, [contenteditable], [role="dialog"], [role="menu"], [role="textbox"], [role="combobox"]') !== null) return;
      e.preventDefault();
      next();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [next]);

  // Nothing waits at all (or nothing is connected): the screen says so and where to go, with no columns to resize.
  if (data !== undefined && data.all === 0) {
    return (
      <section className="app-screen">
        <div className="app-screen__head">
          <h1 className="app-screen__title" tabIndex={-1} ref={titleRef}>
            {TAB_LABEL.queue}
          </h1>
        </div>
        <EmptyState title="The Full queue is empty" hint="No source is connected yet, or nothing is waiting on you. Connect GitHub or Azure DevOps in Settings.">
          <Button variant="primary" onClick={() => go({ tab: 'settings', params: {} })}>
            Open Settings
          </Button>
        </EmptyState>
      </section>
    );
  }

  const left = (
    <nav className="app-views" aria-label="Queue views">
      {views.length === 0 ? <LoadingRows count={5} label="Loading views" /> : null}
      {(['My queue', 'Attention', 'Sources'] as const).map((group) => {
        const mine = views.filter((v) => v.group === group);
        if (mine.length === 0) return null;
        return (
          <div key={group} role="group" aria-label={group} className="app-views__group">
            <span className="app-views__label" aria-hidden="true">
              {group}
            </span>
            {mine.map((v) => (
              <button key={v.id} type="button" className="app-view" aria-current={v.id === f.view ? 'true' : undefined} onClick={() => chooseView(v.id)}>
                <span>{v.label}</span>
                <span className="app-view__count">{v.count}</span>
              </button>
            ))}
          </div>
        );
      })}
      {views.length === 0 ? null : (
        <div role="group" aria-label="Closed" className="app-views__group">
          <span className="app-views__label" aria-hidden="true">
            Closed
          </span>
          <button type="button" className="app-view" onClick={() => go({ tab: 'history', params: {} })}>
            <span>History</span>
          </button>
        </div>
      )}
    </nav>
  );

  const count = data === undefined ? '' : data.total === (current?.count ?? data.total) ? `${data.total} ${data.total === 1 ? 'PR' : 'PRs'}` : `${data.total} of ${current?.count ?? data.total} PRs`;
  const middle = (
    <div className="app-queue">
      <div className="app-screen__head">
        <h1 className="app-screen__title" tabIndex={-1} ref={titleRef}>
          {TAB_LABEL.queue}
        </h1>
        <span className="app-queue__spacer" />
        {mode === 'narrow' ? (
          <Button onClick={() => setViewsOpen(true)} aria-expanded={viewsOpen}>
            Views: {current?.label ?? 'Waiting on me'}
          </Button>
        ) : null}
        <Button variant="primary" onClick={next}>
          Next PR <kbd>n</kbd>
        </Button>
      </div>
      <p className="app-queue__view">
        <strong>{current?.label ?? ''}</strong> <span className="app-count" data-testid="queue-count">{count}</span>
      </p>
      {current === undefined ? null : <p className="app-muted">{current.hint}</p>}
      <form className="app-filters" role="search" aria-label="Filter the queue" onSubmit={(e) => e.preventDefault()}>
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
          empty={
            <EmptyState
              title={f.q === '' ? (hasFilters(f) ? 'No pull requests match these filters' : `No pull requests in ${current?.label ?? 'this view'}`) : `No pull requests match "${f.q}"`}
              hint={hasFilters(f) ? 'Clear a filter to see more.' : (current?.hint ?? '')}
            >
              {hasFilters(f) ? <Button onClick={clear}>Clear filters</Button> : null}
              {f.view !== 'all' ? (
                <Button variant={hasFilters(f) ? 'default' : 'primary'} onClick={() => chooseView('all')}>
                  Show all open ({data?.all ?? 0})
                </Button>
              ) : null}
            </EmptyState>
          }
        />
      )}
    </div>
  );

  const right = <QueueDetail item={selected} missing={f.sel !== '' && selected === undefined && data !== undefined} mode={mode} onClose={closeDetail} />;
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

function SourceTag({ item }: { item: QueueItem }) {
  return <Tag>{SOURCE_NAME[item.source] ?? item.source}</Tag>;
}

/** In a row it is a pointer and touch shortcut, hidden from assistive technology (a listbox may hold only options); the details pane has the same link. */
function OpenInSource({ item, tabbable = true }: { item: QueueItem; tabbable?: boolean }) {
  const href = safeHref(item.url);
  const name = SOURCE_NAME[item.source] ?? item.source;
  return href === undefined ? null : (
    <a className="app-open" href={href} target="_blank" rel="noopener noreferrer" {...(tabbable ? {} : { tabIndex: -1, 'aria-hidden': true })} aria-label={`Open in ${name} (opens in a new tab)`}>
      <Icon name="external" />
    </a>
  );
}

/** A row of the queue (AC-F02-1.3): score, title, platform, repo and number, open in source, author, risk, size, readiness, AI, wait against p75. */
function QueueCard({ item }: { item: QueueItem }) {
  const who = authorLabel(item.author);
  const late = item.waitHours > item.p75Hours;
  const pct = Math.min(100, (item.waitHours / (item.p75Hours * 2)) * 100);
  const over = item.size.added + item.size.deleted > item.size.budget;
  return (
    <div className="app-qcard">
      <span className="app-qcard__score">
        <span className="ui-visually-hidden">Score </span>
        <strong>{item.score}</strong>
      </span>
      <span className="app-qcard__main">
        <span className="app-qcard__title">{item.title}</span>
        <span className="app-qcard__meta">
          <SourceTag item={item} />
          <span>
            {item.repo} #{item.number}
          </span>
          {item.stack === undefined ? null : (
            <span>
              stack {item.stack.position} of {item.stack.of}
            </span>
          )}
        </span>
        <span className="app-qcard__meta">
          <span>
            {who.name} <span className="app-muted">({who.note})</span>
          </span>
        </span>
        <span className="app-qcard__tags">
          <Tag tone={RISK_TONE[item.risk]} {...(item.risk === 'high' ? { icon: 'alert' as const } : {})}>
            {RISK_NAME[item.risk]} risk
          </Tag>
          <span className="app-qcard__size">
            +{lines(item.size.added)} −{lines(item.size.deleted)} in {item.size.files} {item.size.files === 1 ? 'file' : 'files'}
          </span>
          {over ? <Tag tone="warning">Over size budget</Tag> : null}
          <Tag tone={item.checks === 'pass' ? 'success' : item.checks === 'fail' ? 'danger' : 'neutral'} icon={item.checks === 'pass' ? 'check' : item.checks === 'fail' ? 'close' : 'spinner'}>
            {item.checks === 'pass' ? 'Checks passed' : item.checks === 'fail' ? 'Checks failed' : 'Checks running'}
          </Tag>
          <Tag tone={item.approvals.have >= item.approvals.need ? 'success' : 'neutral'}>
            {item.approvals.have}/{item.approvals.need} approvals
          </Tag>
          {item.openThreads > 0 ? <Tag tone="danger">{item.openThreads} open {item.openThreads === 1 ? 'thread' : 'threads'}</Tag> : null}
          {item.conflict ? <Tag tone="danger">Conflict</Tag> : null}
          {item.newCommits > 0 ? <Tag tone="info">{item.newCommits} new {item.newCommits === 1 ? 'commit' : 'commits'} since your review</Tag> : null}
          {item.repliesWaiting > 0 ? <Tag tone="info">{item.repliesWaiting} {item.repliesWaiting === 1 ? 'reply' : 'replies'} waiting on you</Tag> : null}
        </span>
        <span className="app-qcard__ai">
          <Icon name="ai" /> {aiLine(item.ai)}
          {item.ai.state === 'findings' && item.ai.raised ? <Tag tone="ai">Raised</Tag> : null}
          {item.ai.state === 'skipped' ? <span className="app-muted"> ({item.ai.reason})</span> : null}
        </span>
      </span>
      <span className="app-qcard__wait" data-late={late || undefined}>
        <span>
          <strong>{hours(item.waitHours)}</strong> waiting
        </span>
        <span className="app-muted">{late ? `past p75 ${hours(item.p75Hours)}` : `p75 ${hours(item.p75Hours)}`}</span>
        <span className="app-wait" aria-hidden="true">
          <span className="app-wait__fill" style={{ inlineSize: `${pct}%` }} />
        </span>
      </span>
    </div>
  );
}

function Row({ ok, label, text }: { ok: boolean; label: string; text: string }) {
  return (
    <li className="app-check">
      <Icon name={ok ? 'check' : 'close'} />
      <span className="app-check__label">{label}</span>
      <span>
        {ok ? 'Yes: ' : 'No: '}
        {text}
      </span>
    </li>
  );
}

function QueueDetail({ item, missing, mode, onClose }: { item: QueueItem | undefined; missing: boolean; mode: string; onClose: () => void }) {
  const title = useRef<HTMLHeadingElement>(null);
  const shown = item?.prKey;
  useEffect(() => {
    if (mode === 'narrow' && shown !== undefined) title.current?.focus({ preventScroll: true });
  }, [mode, shown]);
  const close = (
    <Button icon="back" onClick={onClose}>
      Back to the queue
    </Button>
  );
  if (item === undefined) {
    return (
      <div className="app-detail">
        {mode === 'narrow' ? close : null}
        {mode === 'narrow' ? <h1 className="ui-visually-hidden">Pull request</h1> : null}
        <EmptyState title={missing ? 'That PR is not in this view' : 'Select a pull request'} hint={missing ? 'It may have been reviewed, merged or moved to another view.' : 'You will see why it is ranked here, its readiness and what the AI found.'} />
      </div>
    );
  }
  const who = authorLabel(item.author);
  const sum = item.factors.reduce((s, x) => s + x.points, 0);
  const late = item.waitHours > item.p75Hours;
  const H = mode === 'narrow' ? 'h2' : 'h3';
  const Title = mode === 'narrow' ? 'h1' : 'h2';
  const owner = item.author.kind === 'human' ? item.author.name : item.author.directedBy;
  const ai = item.ai;
  return (
    <article className="app-detail" aria-labelledby="queue-detail-title">
      {mode === 'narrow' ? close : null}
      <Title id="queue-detail-title" tabIndex={-1} ref={title} className="app-detail__title">
        {item.title}
      </Title>
      <p className="app-detail__meta">
        <SourceTag item={item} /> {item.repo} #{item.number} by {who.name} ({who.note}) <OpenInSource item={item} />
      </p>
      <p>
        <Tag tone={RISK_TONE[item.risk]}>{RISK_NAME[item.risk]} risk</Tag> <span className="app-muted">from {item.riskFrom}</span>
      </p>
      {item.summary === undefined ? null : <p>{item.summary}</p>}

      <section aria-labelledby="q-ai">
        <H id="q-ai">AI review</H>
        <p>
          {ai.state === 'findings'
            ? `The AI review raised ${ai.high} high, ${ai.medium} medium and ${ai.low} low ${ai.high + ai.medium + ai.low === 1 ? 'finding' : 'findings'}${ai.raised ? ' and raised this PR for you' : ''}. AI is advisory: it can raise priority, never lower the risk tier, and a person reads the change.`
            : ai.state === 'none'
              ? 'The AI review found nothing. That is not approval and not a sign the PR is safe: a person reads the change.'
              : ai.state === 'not-run'
                ? 'No AI review has run on this PR.'
                : `AI review skipped: ${ai.reason}.`}
        </p>
        {ai.state === 'findings' || ai.state === 'none' ? <p className="app-muted">{ai.model === undefined ? '' : `${ai.model}. `}{ai.ranAt === undefined ? '' : `Ran ${hoursAgo(ai.ranAt)}.`}</p> : null}
      </section>

      <section aria-labelledby="q-ready">
        <H id="q-ready">Merge readiness</H>
        <ul className="app-checks">
          <Row ok={item.checks === 'pass'} label="Required checks" text={item.checks === 'pass' ? 'all passed' : item.checks === 'fail' ? 'one or more failed' : 'still running'} />
          <Row ok={item.approvals.have >= item.approvals.need} label="Approvals" text={`${item.approvals.have} of ${item.approvals.need}`} />
          <Row ok={item.openThreads === 0} label="Threads" text={item.openThreads === 0 ? 'none open' : `${item.openThreads} unresolved`} />
          <Row ok={!item.conflict} label="Conflicts" text={item.conflict ? 'conflicts with the target branch' : 'none'} />
          <Row ok={owner !== undefined} label="Accountable human" text={owner ?? 'none: assign one, or the agent PR auto-closes'} />
        </ul>
      </section>

      <section aria-labelledby="q-wait">
        <H id="q-wait">Waiting</H>
        <p>
          Waiting {hours(item.waitHours)}; {item.team ?? 'the team'}'s p75 pickup time is {hours(item.p75Hours)}
          {item.p75From === 'default' ? ' (the Global default: this team has no p75 yet)' : ''}.{late ? ` Past p75 by ${hours(item.waitHours - item.p75Hours)}.` : ''}
        </p>
      </section>

      <section aria-labelledby="q-why">
        <H id="q-why">Ranking and provenance</H>
        <p className="app-score">
          <span>Why it is ranked here</span> <strong>Score {item.score}</strong>
        </p>
        <ul className="app-why">
          {item.factors.map((x) => (
            <li key={x.label}>
              <span>{x.label}</span>
              <span className="app-why__pts">{x.points > 0 ? `+${x.points}` : x.points < 0 ? `−${Math.abs(x.points)}` : '0'}</span>
            </li>
          ))}
          <li className="app-why__sum">
            <span>Total</span>
            <span className="app-why__pts" data-testid="why-total">{sum}</span>
          </li>
        </ul>
        <dl className="app-kv">
          <dt>Written by</dt>
          <dd>{who.name} ({item.author.kind})</dd>
          <dt>Directed by</dt>
          <dd>{item.author.kind === 'human' ? 'n/a' : (item.author.directedBy ?? 'nobody assigned')}</dd>
          <dt>Work item</dt>
          <dd>{item.workItem ?? 'none linked'}</dd>
          <dt>Risk tier from</dt>
          <dd className="app-path">{item.riskFrom}</dd>
          <dt>Stack</dt>
          <dd>{item.stack === undefined ? 'standalone' : `${item.stack.name}, ${item.stack.position} of ${item.stack.of}`}</dd>
        </dl>
      </section>
      <p className="app-muted">Review, approve and the other actions arrive with the review screen.</p>
    </article>
  );
}

const hoursAgo = (ms: number, now: number = Date.now()): string => {
  const h = Math.max(0, Math.round((now - ms) / 3_600_000));
  return h < 1 ? 'less than an hour ago' : `${hours(h)} ago`;
};
