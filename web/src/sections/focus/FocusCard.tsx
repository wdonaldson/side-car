import { memo, type MouseEvent } from 'react';
import { type FocusAction, type FocusCard as Card, type FocusReasonEntry, type FocusReasonId } from '@prdash/shared';
import { Button, Icon, OpenInPlatform, Tag, Tooltip } from '../../ui/index.js';
import { ReasonDetail } from './ReasonDetail.js';
import { aiText, authorText, clockTime, hours, NOT_KNOWN, orNotKnown, plain, REASON_ICON, REASON_TEXT, reviewHref, safeHref } from './focus-model.js';
import './focus.css';

export interface FocusCardProps {
  card: Card;
  /** This card is the selected one (`sel` in the address, UX-10). */
  selected?: boolean;
  /** The user clicked the card: the screen writes `sel` to the address. */
  onSelect?: (prKey: string) => void;
  /** The reason the filter in force already names; it is not repeated on the cards (AC-F03-1.5). */
  impliedReason?: FocusReasonId | undefined;
  /** A card action other than Review and Open was used. Without it those actions show as not available. */
  onAction?: (kind: FocusAction['kind'], prKey: string) => void;
  /** Snooze and Not me arrive with T034 and T035: without a handler they show disabled with the reason. */
  onSnooze?: (prKey: string) => void;
  onNotMe?: (prKey: string) => void;
  /** The time the list was read (`asOf`), for ages. */
  now?: number;
}

const RISK_TONE = { high: 'danger', medium: 'warning', low: 'neutral' } as const;

/** A button that cannot be used yet: it says why on hover, focus and tap, and does nothing (the disabled-with-reason convention). */
function Unavailable({ label, reason }: { label: string; reason: string }) {
  return (
    <Tooltip content={reason}>
      <button type="button" className="ui-btn" aria-disabled="true" onClick={(e: MouseEvent) => e.preventDefault()}>
        {label}
      </button>
    </Tooltip>
  );
}

function actionsOf(reasons: readonly FocusReasonEntry[]): FocusAction[] {
  const seen = new Set<string>();
  const out: FocusAction[] = [];
  for (const r of reasons)
    for (const a of r.actions) {
      // Review and Open are the card's own links; there is no Approve anywhere (AC-F03-6.1).
      if (a.kind === 'review' || a.kind === 'open' || seen.has(a.kind)) continue;
      seen.add(a.kind);
      out.push(a);
    }
  return out;
}

function FocusCardView({ card, selected = false, onSelect, impliedReason, onAction, onSnooze, onNotMe, now = Date.now() }: FocusCardProps) {
  const href = safeHref(card.url);
  const shown = card.reasons.filter((r) => r.reason !== impliedReason);
  const own = card.reasons.some((r) => r.reason === 'yours');
  const extra = actionsOf(card.reasons);
  const risk = card.risk;
  return (
    <article className="focus-card" data-selected={selected || undefined} data-pr={card.prKey} aria-label={plain(card.title, 200)}>
      <header className="focus-card__head">
        <button type="button" className="focus-card__title" aria-pressed={selected} onClick={() => onSelect?.(card.prKey)}>
          {plain(card.title, 500)}
        </button>
        <span className="focus-meta">
          <Tag>{card.source === 'github' ? 'GitHub' : 'Azure DevOps'}</Tag>
          {card.draft ? <Tag tone="warning">Draft</Tag> : null}
          <span>
            {plain(card.repo, 240)} #{card.number}
          </span>
          <span>{authorText(card.author)}</span>
          <span>waiting {hours(card.waitHours)}</span>
        </span>
      </header>

      {card.hiddenUntil === undefined ? null : (
        <p className="focus-card__hidden">
          <Tag tone="info" icon="stale">
            Hidden until {clockTime(card.hiddenUntil)}
          </Tag>
        </p>
      )}

      {shown.length === 0 ? null : (
        <ul className="focus-reasons" aria-label="Why this is here">
          {shown.map((r) => (
            <li key={r.reason}>
              <Tooltip content={`${REASON_TEXT[r.reason].means} (${plain(r.criterionId, 120)})`} focusable>
                <Tag tone={r.reason === 'raised' ? 'ai' : 'info'} icon={REASON_ICON[r.reason]}>
                  {plain(r.tag, 120)}
                </Tag>
              </Tooltip>
            </li>
          ))}
        </ul>
      )}

      <div className="focus-facts">
        <Tag tone={risk === 'unknown' ? 'neutral' : RISK_TONE[risk]}>{risk === 'unknown' ? `Risk ${NOT_KNOWN}` : `${risk[0]?.toUpperCase() ?? ''}${risk.slice(1)} risk`}</Tag>
        {card.conflict === true ? <Tag tone="danger">Conflict</Tag> : card.conflict === 'unknown' ? <Tag>Mergeability {NOT_KNOWN}</Tag> : null}
        {card.newCommits === 'unknown' ? <Tag>New commits {NOT_KNOWN}</Tag> : card.newCommits > 0 ? <Tag tone="info">{card.newCommits} new since your review</Tag> : null}
        {card.repliesWaiting === 'unknown' ? <Tag>Replies {NOT_KNOWN}</Tag> : card.repliesWaiting > 0 ? <Tag tone="info">{card.repliesWaiting} waiting on you</Tag> : null}
        <Tag>Approvals needed: {orNotKnown(card.approvalsNeeded, String)}</Tag>
      </div>

      <p className="focus-card__ai" data-ai={card.ai.state}>
        <Icon name="ai" /> {aiText(card.ai)}
      </p>

      {shown.map((r) => (
        <ReasonDetail key={r.reason} entry={r} now={now} />
      ))}

      <footer className="focus-card__actions">
        <a className="ui-btn ui-btn--primary" href={reviewHref(card.prKey)}>
          {own ? 'Open' : 'Review'}
        </a>
        {href === undefined ? null : <OpenInPlatform platform={card.source} href={href} />}
        {extra.map((a) =>
          a.disabled !== undefined ? (
            <Unavailable key={a.kind} label={a.label} reason={a.disabled} />
          ) : onAction === undefined ? (
            <Unavailable key={a.kind} label={a.label} reason="Not available here yet." />
          ) : (
            <Button key={a.kind} onClick={() => onAction(a.kind, card.prKey)}>
              {a.label}
            </Button>
          ),
        )}
        {onSnooze === undefined ? <Unavailable label="Snooze" reason="Snoozing arrives in a later update." /> : <Button onClick={() => onSnooze(card.prKey)}>Snooze</Button>}
        {onNotMe === undefined ? <Unavailable label="Not me" reason="Handing a PR to someone else arrives in a later update." /> : <Button onClick={() => onNotMe(card.prKey)}>Not me</Button>}
      </footer>
    </article>
  );
}

export const FocusCard = memo(FocusCardView);
