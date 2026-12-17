import type { CriticalItem } from '@prdash/shared';
import { Icon, OpenInPlatform, Tag, Tooltip } from '../../ui/index.js';
import { authorText, hours, plain, reviewHref, safeHref } from './focus-model.js';
import './focus.css';

/** What is hidden when the row's "1h" is used: the PR, or the system alert. */
export const hideSubject = (item: CriticalItem): string => (item.kind === 'pr' ? `pr:${item.prKey}` : `alert:${item.alertId}`);

export interface CriticalRowProps {
  item: CriticalItem;
  /** The user hid the item for an hour. The screen calls `focusHide` and redraws from its answer. */
  onHide: (subject: string) => void;
}

/**
 * One compact row of Critical (F03 T012): the reasons it is critical as red chips with text, then platform, repo and number and
 * age, one primary action (Review now, Open for the user's own PR, or Renew PAT for a credential), Open in source in a new tab,
 * and a clock button ("1 hour" on screen, "Hide for 1 hour" to assistive technology: the visible words must be in the name, WCAG 2.5.3) to hide it for an hour. Static: nothing moves, and the row wraps at 390 px.
 */
export function CriticalRow({ item, onHide }: CriticalRowProps) {
  const hide = (
    <Tooltip content="Hide for 1 hour">
      <button type="button" className="ui-btn ui-btn--ghost" aria-label="Hide for 1 hour" onClick={() => onHide(hideSubject(item))}>
        <Icon name="stale" />
        <span>1 hour</span>
      </button>
    </Tooltip>
  );
  if (item.kind === 'system') {
    return (
      <li className="focus-critical-row" data-kind="system">
        <div className="focus-critical-row__main">
          <span className="focus-chips">
            <Tag tone="danger" icon="alert">
              {item.level === 'now' ? 'Now' : item.level === 'today' ? 'Today' : 'Soon'}
            </Tag>
          </span>
          <span className="focus-critical-row__title">{plain(item.label, 240)}</span>
        </div>
        <div className="focus-critical-row__actions">
          <a className="ui-btn ui-btn--primary" href={item.link}>
            Renew PAT
          </a>
          {hide}
        </div>
      </li>
    );
  }
  const href = safeHref(item.url);
  const own = item.reasons.some((r) => r.reason === 'yours');
  return (
    <li className="focus-critical-row" data-kind="pr">
      <div className="focus-critical-row__main">
        <span className="focus-chips">
          {item.urgency.map((u) => (
            <Tag key={u.criterionId} tone="danger" icon="alert">
              {plain(u.label, 120)}
              {u.value === undefined ? null : `: ${plain(u.value, 60)}`}
            </Tag>
          ))}
        </span>
        <span className="focus-critical-row__title">{plain(item.title, 500)}</span>
        <span className="focus-meta">
          <Tag>{item.source === 'github' ? 'GitHub' : 'Azure DevOps'}</Tag>
          {item.draft ? <Tag tone="warning">Draft</Tag> : null}
          <span>
            {plain(item.repo, 240)} #{item.number}
          </span>
          <span>{authorText(item.author)}</span>
          <span>waiting {hours(item.waitHours)}</span>
        </span>
      </div>
      <div className="focus-critical-row__actions">
        <a className="ui-btn ui-btn--primary" href={reviewHref(item.prKey)}>
          {own ? 'Open' : 'Review now'}
        </a>
        {href === undefined ? null : <OpenInPlatform platform={item.source} href={href} />}
        {hide}
      </div>
    </li>
  );
}
