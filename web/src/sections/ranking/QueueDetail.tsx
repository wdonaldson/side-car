import { useEffect, useRef, type ReactNode } from 'react';
import { safeHref, type QueueItem } from '@prdash/shared';
import { Button, EmptyState, Icon, OpenInPlatform, Tag, type LayoutMode } from '../../ui/index.js';
import { ReadinessChecklist } from '../facts/index.js';
import { aiSentence, authorLabel, detailModel, hoursAgo, platformName, riskParts } from './queue-model.js';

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
  /**
   * The action buttons for the shown PR, under its header. The composition root gives them, because `ranking` does not depend on the section
   * that owns them (F05 T010). Absent: no column of actions.
   */
  actions?: ((item: QueueItem) => ReactNode) | undefined;
}

/**
 * The details column (AC-F02-1.1, 1.2, 2.1, 2.2; AC-F05-1.1), in the order of the prototype: the header with Open in source, the action
 * buttons (all disabled with their reason in v0.1), the AI review in words, the wait against p75, then "Merge readiness" and "Ranking and
 * provenance", each collapsed: one word and one line say what is in them, and the factors with their points and the total are inside.
 */
export function QueueDetail({ item, missing, mode, onClose, onBackToList, onShowAll, actions }: QueueDetailProps) {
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
  const risk = riskParts(item);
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
      {actions === undefined ? null : <div className="queue-detail__actions">{actions(item)}</div>}
      <p>
        <Tag tone={RISK_TONE[item.risk]}>{RISK_NAME[item.risk]}</Tag> <span className="queue-muted">{risk.reason ?? `from ${risk.rule ?? ''}`}</span>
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

      <section aria-labelledby="q-wait">
        <h3 id="q-wait">Waiting</h3>
        <p>{m.wait}</p>
      </section>

      <ReadinessChecklist readiness={item.readiness} />

      <details className="queue-rank">
        <summary className="queue-rank__summary">
          <Icon name="chevron-right" />
          <h3 id="q-why">Ranking and provenance</h3>
          <span className="queue-muted">score {item.score}</span>
        </summary>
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
            {who.noOwner ? <> <Tag tone="warning">No owner</Tag></> : null}
          </dd>
          <dt>Directed by</dt>
          <dd>{item.author.kind === 'agent' ? (item.author.directedBy ?? (item.author.ownerUnknown === true ? 'not known yet' : 'nobody assigned')) : item.author.kind === 'unknown' ? 'not known' : 'n/a'}</dd>
          <dt>Work item</dt>
          <dd>{item.workItem ?? 'none linked'}</dd>
          <dt>Risk rule</dt>
          <dd>{risk.rule ?? risk.reason}</dd>
          <dt>Matched path</dt>
          <dd className="queue-path">{risk.path ?? (risk.reason === undefined ? 'none: the rule did not match on a path' : 'none')}</dd>
          <dt>Stack</dt>
          <dd>{item.stack === undefined ? 'standalone' : `${item.stack.name}, ${String(item.stack.position)} of ${String(item.stack.of)}`}</dd>
        </dl>
      </details>
    </article>
  );
}
