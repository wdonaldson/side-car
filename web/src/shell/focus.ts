const TABBABLE = [
  'a[href]',
  'button:not([disabled])',
  'input:not([disabled]):not([type="hidden"])',
  'select:not([disabled])',
  'textarea:not([disabled])',
  'summary',
  '[tabindex]:not([tabindex="-1"])',
].join(',');

/** Tabbable elements inside a container, in DOM order, skipping hidden and inert subtrees. */
export function focusableIn(root: HTMLElement): HTMLElement[] {
  return [...root.querySelectorAll<HTMLElement>(TABBABLE)].filter(
    (el) => el.closest('[hidden], [inert]') === null && el.getAttribute('tabindex') !== '-1',
  );
}

/**
 * Where a Tab press must send focus to keep it inside `root`, or null when the browser's own move stays
 * inside. Used by Sheet's focus trap. With nothing tabbable inside, focus stays on the container.
 */
export function trapTarget(root: HTMLElement, active: Element | null, shift: boolean): HTMLElement | null {
  const items = focusableIn(root);
  const first = items[0];
  const last = items[items.length - 1];
  if (first === undefined || last === undefined) return root;
  const inside = active !== null && root.contains(active);
  if (!inside) return shift ? last : first;
  if (shift && active === first) return last;
  if (!shift && active === last) return first;
  return null;
}
