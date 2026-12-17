import { useEffect, useRef, useState } from 'react';
import { count, FOCUS_REASON_IDS, type FocusReasonId, type FocusResponse } from '@prdash/shared';
import { Button, Icon, Tag, Tooltip } from '../../ui/index.js';
import { REASON_ICON, REASON_KEY, REASON_TEXT } from './focus-model.js';
import './focus.css';

export interface ReasonTilesProps {
  tiles: FocusResponse['tiles'];
  /** PRs a reason could not judge because a fact it needs is unknown; each is told beside its tile, never counted in it. */
  leftOut?: FocusResponse['leftOut'];
  /** The reason filter in force (`ff` in the address). */
  active?: FocusReasonId | undefined;
  /** A tile was chosen, or the filter was cleared (`undefined`). The screen writes it to the address. */
  onChange: (next: FocusReasonId | undefined) => void;
  /** Force the slim row (stories and tests); otherwise it follows the scroll. */
  slim?: boolean;
}

/**
 * The five reason tiles above Other (F03 T011): large blocks with their counts, a click or `1` to `5` filters, a second click or
 * "Show all" clears. Pinned at the top while the list scrolls and a slim row once it has; a scrollable row of chips at 390 px.
 * The counts are Other's only. A PR a reason could not judge is told beside the tile ("2 not judged"), never counted in it.
 */
export function ReasonTiles({ tiles, leftOut = [], active, onChange, slim }: ReasonTilesProps) {
  const sentinel = useRef<HTMLDivElement>(null);
  const [scrolled, setScrolled] = useState(false);
  useEffect(() => {
    const el = sentinel.current;
    if (el === null || typeof IntersectionObserver === 'undefined') return;
    const watch = new IntersectionObserver(([entry]) => {
      if (entry !== undefined) setScrolled(!entry.isIntersecting);
    });
    watch.observe(el);
    return () => watch.disconnect();
  }, []);
  const isSlim = slim ?? scrolled;
  const countOf = (id: FocusReasonId): number => tiles.find((t) => t.reason === id)?.count ?? 0;
  return (
    <>
      <div ref={sentinel} className="focus-tiles__sentinel" aria-hidden="true" />
      <nav className="focus-tiles" aria-label="Filter by reason" data-slim={isSlim || undefined}>
        <ul className="focus-tiles__row">
          {FOCUS_REASON_IDS.map((id) => {
            const text = REASON_TEXT[id];
            const n = countOf(id);
            const isActive = active === id;
            const missed = leftOut.filter((l) => l.reason === id);
            const missedCount = missed.reduce((sum, l) => sum + l.count, 0);
            return (
              <li key={id} className="focus-tile-item">
                <button type="button" className="focus-tile" data-reason={id} aria-pressed={isActive} aria-keyshortcuts={REASON_KEY[id]} onClick={() => onChange(isActive ? undefined : id)}>
                  <Icon name={REASON_ICON[id]} />
                  <span className="focus-tile__label">{text.tile}</span>
                  <span className="focus-tile__count">
                    {n}
                    <span className="ui-visually-hidden"> in Other</span>
                  </span>
                </button>
                {missedCount === 0 ? null : (
                  <Tooltip content={missed.map((l) => l.because).join(' ')} focusable>
                    <Tag tone="warning" icon="info">
                      {missedCount} not judged
                    </Tag>
                  </Tooltip>
                )}
              </li>
            );
          })}
          {active === undefined ? null : (
            <li className="focus-tile-item">
              <Button variant="ghost" onClick={() => onChange(undefined)}>
                Show all
              </Button>
            </li>
          )}
        </ul>
        {active === undefined ? null : (
          <p className="focus-tiles__note" role="status">
            Showing {count(countOf(active), 'PR')} because {REASON_TEXT[active].tag.toLowerCase()}. The cards leave that reason out.
          </p>
        )}
      </nav>
    </>
  );
}
