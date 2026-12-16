import { useEffect, useRef, useState, type KeyboardEvent, type MouseEvent, type ReactNode } from 'react';
import { nextIndex } from './card-nav.js';
import { EmptyState, LoadingRows } from './states.js';
import './ui.css';
import './CardList.css';

export interface CardState {
  selected: boolean;
  index: number;
}

export interface CardListProps<T> {
  /** The list's accessible name. */
  label: string;
  items: readonly T[];
  getKey: (item: T) => string;
  renderCard: (item: T, state: CardState) => ReactNode;
  /**
   * Links or buttons that belong to a card but sit beside it, not inside it: an option may not contain controls (a
   * screen reader reads its content as plain text). They are placed over the card's top corner, and are reachable by
   * pointer and touch; the same action must also be available in the card's details for keyboard users.
   */
  renderAside?: (item: T, state: CardState) => ReactNode;
  /** The selected card's key (controlled). Omit to let the list keep it. */
  selectedKey?: string | null;
  onSelect?: (key: string, item: T) => void;
  /** Enter, Space or a click on a card (open it). */
  onActivate?: (key: string, item: T) => void;
  loading?: boolean;
  loadingCount?: number;
  /** Shown instead of the list when there are no items and nothing is loading. */
  empty?: ReactNode;
  /**
   * Also let `j` and `k` move the selection when focus is not on a control (the page's shortcut model).
   * Off by default: the screen enables it on the one list the keys belong to.
   */
  globalKeys?: boolean;
}

const INTERACTIVE = 'input, textarea, select, button, a[href], summary, [contenteditable], [role="textbox"], [role="combobox"]';

/** A keyboard-navigable list of cards: one tab stop (roving focus), j/k or arrows select, Enter opens. */
export function CardList<T>(props: CardListProps<T>) {
  const { label, items, getKey, renderCard, onSelect, onActivate, loading = false, loadingCount = 3, globalKeys = false } = props;
  const [inner, setInner] = useState<string | null>(null);
  const selectedKey = props.selectedKey === undefined ? inner : props.selectedKey;
  const list = useRef<HTMLUListElement>(null);

  const keys = items.map(getKey);
  const selectedIndex = selectedKey === null ? -1 : keys.indexOf(selectedKey);
  const tabStop = selectedIndex >= 0 ? selectedIndex : 0;

  const select = (index: number, focus: boolean) => {
    const item = items[index];
    const key = keys[index];
    if (item === undefined || key === undefined) return;
    if (key !== selectedKey) {
      setInner(key);
      onSelect?.(key, item);
    }
    const el = list.current?.querySelectorAll<HTMLElement>('[role="option"]')[index];
    if (focus) el?.focus();
    else el?.scrollIntoView?.({ block: 'nearest' });
  };

  const onKeyDown = (e: KeyboardEvent<HTMLUListElement>) => {
    // Only when the card itself has focus: a control inside a card keeps its own keys.
    const option = (e.target as HTMLElement).closest('[role="option"]');
    if (option === null || e.target !== option || e.ctrlKey || e.metaKey || e.altKey) return;
    const index = Number(option.getAttribute('data-index'));
    if (e.key === 'Enter' || e.key === ' ') {
      e.preventDefault();
      const item = items[index];
      const key = keys[index];
      if (item !== undefined && key !== undefined) onActivate?.(key, item);
      return;
    }
    const to = nextIndex(items.length, index, e.key);
    if (to === null) return;
    e.preventDefault();
    // Handled here: stop the event, so the page-level j/k handler never sees it as well (preventDefault alone does
    // not hold for an event that is not cancelable, such as a synthetic one).
    e.stopPropagation();
    select(to, true);
  };

  const latest = useRef({ selectedIndex, select });
  latest.current = { selectedIndex, select };
  useEffect(() => {
    if (!globalKeys) return;
    const onKey = (e: globalThis.KeyboardEvent) => {
      if (e.defaultPrevented || e.ctrlKey || e.metaKey || e.altKey || (e.key !== 'j' && e.key !== 'k')) return;
      const target = e.target instanceof Element ? e.target : null;
      if (target !== null && target !== document.body && target.closest(INTERACTIVE) !== null) return;
      const to = nextIndex(items.length, latest.current.selectedIndex, e.key);
      if (to === null) return;
      e.preventDefault();
      latest.current.select(to, false);
    };
    document.addEventListener('keydown', onKey);
    return () => document.removeEventListener('keydown', onKey);
  }, [globalKeys, items.length]);

  if (loading) return <LoadingRows count={loadingCount} label={`Loading ${label}`} />;
  if (items.length === 0) return <div className="card-list-status">{props.empty ?? <EmptyState title="Nothing here" />}</div>;

  return (
    <ul className="card-list" role="listbox" aria-label={label} ref={list} onKeyDown={onKeyDown}>
      {items.map((item, index) => {
        const key = keys[index] as string;
        const selected = index === selectedIndex;
        const aside = props.renderAside?.(item, { selected, index });
        const option = {
          role: 'option',
          'aria-selected': selected,
          tabIndex: index === tabStop ? 0 : -1,
          'data-index': index,
          className: 'card-list__item',
          onClick: (e: MouseEvent<HTMLElement>) => {
            // A control inside the card (snooze, a link) does its own thing.
            if ((e.target as Element).closest(INTERACTIVE) !== null) return;
            select(index, false);
            onActivate?.(key, item);
          },
        } as const;
        const card = renderCard(item, { selected, index });
        if (aside === undefined || aside === null) {
          return (
            <li key={key} {...option}>
              {card}
            </li>
          );
        }
        return (
          <li key={key} role="presentation" className="card-list__row">
            <div {...option}>{card}</div>
            <div className="card-list__aside">{aside}</div>
          </li>
        );
      })}
    </ul>
  );
}
