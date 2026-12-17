import type { CriticalItem } from '@prdash/shared';
import { CriticalRow } from './CriticalRow.js';
import './focus.css';

export interface CriticalProps {
  items: readonly CriticalItem[];
  /** Critical holds more than `focus.criticalWarnAt` items. */
  warn: boolean;
  /** The setting's value, named in the notice. */
  warnAt: number;
  onHide: (subject: string) => void;
}

/** Where the warning sends the user: Settings, Focus and urgency (F03 T019). */
export const CRITICAL_SETTINGS_HASH = '#tab=settings&scope=global&stab=focus';

/**
 * Critical (F03 T012), at the top and not there at all when empty. Every item is shown: no rotation, no cap and nothing behind a
 * fold. Above `focus.criticalWarnAt` items a notice says so and links to the urgency settings, which is the way to make less of
 * it critical.
 */
export function Critical({ items, warn, warnAt, onHide }: CriticalProps) {
  if (items.length === 0) return null;
  return (
    <section className="focus-critical" aria-labelledby="focus-critical-title">
      <h2 id="focus-critical-title" className="focus-section-title">
        Critical <span className="focus-section-title__count">{items.length}</span>
      </h2>
      {warn ? (
        <p className="focus-critical__warn" role="status">
          {items.length} items are critical, more than the {warnAt} you set. When everything is critical nothing is.{' '}
          <a href={CRITICAL_SETTINGS_HASH}>Change what counts as critical</a>
        </p>
      ) : null}
      <ul className="focus-critical__list">
        {items.map((item) => (
          <CriticalRow key={item.kind === 'pr' ? item.prKey : item.alertId} item={item} onHide={onHide} />
        ))}
      </ul>
    </section>
  );
}
