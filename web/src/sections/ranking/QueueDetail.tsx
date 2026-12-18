import { useEffect, useRef } from 'react';
import { safeHref, type QueueItem } from '@prdash/shared';
import { Button, EmptyState, Icon, OpenInPlatform, Tag, type LayoutMode } from '../../ui/index.js';
import { aiSentence, authorLabel, detailModel, hoursAgo, platformName } from './queue-model.js';

const RISK_NAME = { high: 'High risk', medium: 'Medium risk', low: 'Low risk', unknown: 'Risk unknown' } as const;
const RISK_TONE = { high: 'danger', medium: 'warning', low: 'neutral', unknown: 'neutral' } as const;

export interface QueueDetailProps {
  item: QueueItem | undefined;
  /** The address names a PR that is not in this view (it was reviewed, merged or moved). */
  missing: boolean;
  mode: LayoutMode;
  onClose: () => void;
  /** The way back from a PR that is not in this view: drops the selection, and the keyboard returns to the list. */
  onBackToList: () => void;
  /** Shown beside it when the view is not "All open", where the PR may still be. */
  onShowAll?: (() => void) | undefined;
}

/**
 * The details column (AC-F02-1.1, 1.2, 2.1, 2.2): merge readiness, the AI review in words, the wait against p75, and
 * "Ranking and provenance" listing every factor with its points and the total. M1 shows no actions; they arrive with
 * the review screen.
 */
export function QueueDetail({ item, missing, mode, onClose, onBackToList, onShowAll }: QueueDetailProps) {
  const title = useRef<HTMLHeadingElement>(null);
  const shown = item?.prKey;
  useEffect(() => {
    if (mode !== 'narrow' || shown === undefined) return;
    // On a phone the PR is a page of its own: focus goes to its title. The shell has just moved focus to the screen's
    // heading for the new history entry, so this runs after it.
    const timer = setTimeout(() => title.current?.focus({ preventScroll: true }), 0);
    return () => clearTimeout(timer);
  }, [mode, shown]);
  const close = (
    <Button icon="back" onClick={onClose}>
      Back to the queue
    </Button>
  );
  if (item === undefined) {
    return (
      <div className="queue-detail">
        {mode === 'narrow' ? close : null}
        {mode === 'narrow' ? <h2 className="ui-visually-hidden">Pull request</h2> : null}
        <EmptyState
          title={missing ? 'That PR is not in this view' : 'Select a pull request'}
          hint={missing ? 'It may have been reviewed, merged or moved to another view.' : 'You will see why it is ranked here, its readiness and what the AI found.'}
        >
          {missing && mode !== 'narrow' ? <Button onClick={onBackToList}>Back to the list</Button> : null}
          {missing && onShowAll !== undefined ? <Button onClick={onShowAll}>Show all open</Button> : null}
        </EmptyState>
      </div>
    );
  }
  const m = detailModel(item);
  const who = authorLabel(item.author);
  const ai = item.ai;
  const href = safeHref(item.url);
  return (
    <article className="queue-detail" aria-labelledby="queue-detail-title">
      {mode === 'narrow' ? close : null}
      <h2 id="queue-detail-title" tabIndex={-1} ref={title} className="queue-detail__title">
        {item.title}
      </h2>
      <p className="queue-detail__meta">
        <Tag>{platformName(item.source)}</Tag> {item.draft === true ? <Tag tone="warning">Draft</Tag> : null} {item.repo} #{item.number} by {who.name} ({who.note})
      </p>
      {href === undefined ? null : (
        <p>
          <OpenInPlatform platform={item.source === 'github' ? 'github' : 'ado'} href={href} />
        </p>
      )}
      <p>
        <Tag tone={RISK_TONE[item.risk]}>{RISK_NAME[item.risk]}</Tag> <span className="queue-muted">{item.risk === 'unknown' ? item.riskFrom : `from ${item.riskFrom}`}</span>
      </p>
      <p>
        {m.sizeLine}
        {m.overBudget ? ' (over the size budget)' : ''}
      </p>
      {item.summary === undefined ? null : <p>{item.summary}</p>}

      <section aria-labelledby="q-ai">
        <h3 id="q-ai">AI review</h3>
        <p>{aiSentence(ai)}</p>
        {ai.state === 'findings' || ai.state === 'none' ? (
          <p className="queue-muted">
            {ai.model === undefined ? '' : `${ai.model}. `}
            {ai.ranAt === undefined ? '' : `Ran ${hoursAgo(ai.ranAt)}.`}
          </p>
        ) : null}
      </section>

      <section aria-labelledby="q-ready">
        <h3 id="q-ready">Merge readiness</h3>
        <ul className="queue-checks">
          {m.readiness.map((r) => (
            <li key={r.label} className="queue-check">
              <Icon name={r.ok ? 'check' : 'close'} />
              <span className="queue-check__label">{r.label}</span>
              <span>
                {r.ok ? 'Yes: ' : 'No: '}
                {r.text}
              </span>
            </li>
          ))}
        </ul>
      </section>

      <section aria-labelledby="q-wait">
        <h3 id="q-wait">Waiting</h3>
        <p>{m.wait}</p>
      </section>

      <section aria-labelledby="q-why">
        <h3 id="q-why">Ranking and provenance</h3>
        <p className="queue-score">
          <span>Why it is ranked here</span> <strong>Score {item.score}</strong>
        </p>
        <ul className="queue-why">
          {m.factors.map((f) => (
            <li key={f.label}>
              <span>{f.label}</span>
              <span className="queue-why__pts">{f.points}</span>
            </li>
          ))}
          <li className="queue-why__sum">
            <span>Total</span>
            <span className="queue-why__pts" data-testid="why-total">
              {m.total}
            </span>
          </li>
        </ul>
        <dl className="queue-kv">
          <dt>Written by</dt>
          <dd>
            {who.name} ({item.author.kind})
          </dd>
          <dt>Directed by</dt>
          <dd>{item.author.kind === 'agent' ? (item.author.directedBy ?? 'nobody assigned') : item.author.kind === 'unknown' ? 'not known' : 'n/a'}</dd>
          <dt>Work item</dt>
          <dd>{item.workItem ?? 'none linked'}</dd>
          <dt>Risk tier from</dt>
          <dd className="queue-path">{item.riskFrom}</dd>
          <dt>Stack</dt>
          <dd>{item.stack === undefined ? 'standalone' : `${item.stack.name}, ${String(item.stack.position)} of ${String(item.stack.of)}`}</dd>
        </dl>
      </section>
      <p className="queue-muted">Review, approve and the other actions arrive with the review screen.</p>
    </article>
  );
}
