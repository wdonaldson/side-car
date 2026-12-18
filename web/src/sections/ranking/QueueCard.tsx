import { memo } from 'react';
import type { QueueItem } from '@prdash/shared';
import { count, openInPlatform, safeHref } from '@prdash/shared';
import { Icon, Tag } from '../../ui/index.js';
import { aiLine, authorLabel, changedLines, hours, platformName, riskParts, sizeText } from './queue-model.js';

const RISK_NAME = { high: 'High risk', medium: 'Medium risk', low: 'Low risk', unknown: 'Risk unknown' } as const;
const RISK_TONE = { high: 'danger', medium: 'warning', low: 'neutral', unknown: 'neutral' } as const;

/**
 * The link to the PR on its platform for a row. It sits beside the row's option, not inside it (a listbox holds only
 * options), so it is a pointer and touch shortcut hidden from assistive technology; the details column has the real
 * link, reachable by keyboard.
 */
function OpenInSourceView({ item, tabbable = true }: { item: QueueItem; tabbable?: boolean }) {
  const href = safeHref(item.url);
  return href === undefined ? null : (
    <a className="queue-open" href={href} target="_blank" rel="noopener noreferrer" {...(tabbable ? {} : { tabIndex: -1, 'aria-hidden': true })} aria-label={`${openInPlatform(item.source === 'github' ? 'github' : 'ado')} (opens in a new tab)`}>
      <Icon name="external" />
    </a>
  );
}

/**
 * A row of the queue (AC-F02-1.3): score, title, platform, repo and number, the author with the directing human or no
 * owner, risk, size (and over budget), merge readiness, the AI state in words, and the wait with a bar against p75.
 * When the middle column narrows the lowest-priority cells hide first, by container width (labels, then size, then
 * age); the title, the status and the AI state never hide. On a phone a row is a card.
 */
function QueueCardView({ item }: { item: QueueItem }) {
  const who = authorLabel(item.author);
  const riskRule = riskParts(item).rule;
  const late = item.waitHours > item.p75Hours;
  const pct = Math.min(100, (item.waitHours / (item.p75Hours * 2)) * 100);
  const known = changedLines(item);
  const over = known !== undefined && known > item.size.budget;
  return (
    <div className="queue-card">
      <span className="queue-card__score">
        <span className="ui-visually-hidden">Score </span>
        <strong>{item.score}</strong>
      </span>
      <span className="queue-card__main">
        <span className="queue-card__title">{item.title}</span>
        <span className="queue-card__meta">
          <Tag>{platformName(item.source)}</Tag>
          {item.draft === true ? <Tag tone="warning">Draft</Tag> : null}
          <span>
            {item.repo} #{item.number}
          </span>
          {item.stack === undefined ? null : (
            <span>
              stack {item.stack.position} of {item.stack.of}
            </span>
          )}
          <span className="queue-card__author">
            {who.name} <span className="queue-muted">({who.note})</span>
            {who.noOwner ? <Tag tone="warning">No owner</Tag> : null}
          </span>
        </span>
        <span className="queue-card__status">
          <Tag tone={RISK_TONE[item.risk]} {...(item.risk === 'high' ? { icon: 'alert' as const } : {})}>
            {RISK_NAME[item.risk]}
            {riskRule === undefined ? '' : `: ${riskRule}`}
          </Tag>
          <Tag tone={item.checks === 'pass' ? 'success' : item.checks === 'fail' ? 'danger' : 'neutral'} icon={item.checks === 'pass' ? 'check' : item.checks === 'fail' ? 'close' : item.checks === 'none' || item.checks === 'unknown' ? 'alert' : 'spinner'}>
            {item.checks === 'pass' ? 'Checks passed' : item.checks === 'fail' ? 'Checks failed' : item.checks === 'none' ? 'No checks required' : item.checks === 'unknown' ? 'Checks not known' : 'Checks running'}
          </Tag>
          <Tag tone={typeof item.approvals.need === 'number' && item.approvals.have >= item.approvals.need ? 'success' : 'neutral'}>
            {item.approvals.have}/{item.approvals.need === 'unknown' ? 'unknown' : item.approvals.need} approvals
          </Tag>
          {item.openThreads > 0 ? <Tag tone="danger">{count(item.openThreads, 'open thread')}</Tag> : null}
          {item.conflict === true ? <Tag tone="danger">Conflict</Tag> : item.conflict === 'unknown' ? <Tag>Mergeability unknown</Tag> : null}
        </span>
        <span className="queue-card__labels">
          {over ? <Tag tone="warning">Over size budget</Tag> : null}
          {typeof item.newCommits === 'number' && item.newCommits > 0 ? <Tag tone="info">{count(item.newCommits, 'new commit')} since your review</Tag> : null}
          {typeof item.repliesWaiting === 'number' && item.repliesWaiting > 0 ? <Tag tone="info">{count(item.repliesWaiting, 'reply', 'replies')} waiting on you</Tag> : null}
          {item.newCommits === 'unknown' ? <Tag>New commits unknown</Tag> : null}
          {item.repliesWaiting === 'unknown' ? <Tag>Replies unknown</Tag> : null}
        </span>
        <span className="queue-card__size">
          {sizeText(item)}
        </span>
        <span className="queue-card__ai">
          <Icon name="ai" /> {aiLine(item.ai)}
          {item.ai.state === 'findings' && item.ai.raised ? <Tag tone="ai">Raised</Tag> : null}
          {item.ai.state === 'skipped' ? <span className="queue-muted"> ({item.ai.reason})</span> : null}
        </span>
      </span>
      <span className="queue-card__wait" data-late={late || undefined}>
        <span>
          <strong>{hours(item.waitHours)}</strong> waiting
        </span>
        <span className="queue-muted">{late ? `past p75 ${hours(item.p75Hours)}` : `p75 ${hours(item.p75Hours)}`}</span>
        <span className="queue-wait" aria-hidden="true">
          <span className="queue-wait__fill" style={{ inlineSize: `${String(pct)}%` }} />
        </span>
      </span>
    </div>
  );
}

/**
 * A row is the same row when its PR is the same, by value: each read of the queue makes new objects, and after a sync
 * most PRs are unchanged, so only the rows that changed render again (AC-F02-5.1: 500 rows in under 100 ms).
 */
/** Equal by value, without building a string of each side: a queue read compares every row, 500 of them, on the user's laptop. */
export const equalValue = (a: unknown, b: unknown): boolean => {
  if (a === b) return true;
  if (typeof a !== 'object' || typeof b !== 'object' || a === null || b === null) return false;
  if (Array.isArray(a) !== Array.isArray(b)) return false;
  const x = a as Record<string, unknown>;
  const y = b as Record<string, unknown>;
  const keys = Object.keys(x);
  if (keys.length !== Object.keys(y).length) return false;
  for (const k of keys) if (!(k in y) || !equalValue(x[k], y[k])) return false;
  return true;
};

export const sameItem = (a: { item: QueueItem }, b: { item: QueueItem }): boolean => equalValue(a.item, b.item);

export const QueueCard = memo(QueueCardView, sameItem);
export const OpenInSource = memo(OpenInSourceView, (a, b) => a.tabbable === b.tabbable && sameItem(a, b));
