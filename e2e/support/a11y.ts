// The shared accessibility baseline for every UI section's Playwright suite (F00 T051, #227): axe at WCAG 2.2 AA, a check that
// every control a keyboard user needs can be reached with Tab and that none traps focus, and a check that every control has
// an accessible name. One place for the tag list and the wording of a failure, so a section's spec is one call and the
// baseline moves for all of them at once. Specs import it as `../support/a11y.js`.

import AxeBuilder from '@axe-core/playwright';
import { expect, type Page } from '@playwright/test';

/** WCAG 2.0 and 2.1 A and AA, and 2.2 AA: the baseline every screen and every open overlay must pass. */
export const AXE_TAGS = ['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'wcag22aa'];

/** The axe rules that say a control has no accessible name. `labelProblems` runs only these, so a failure names the control. */
export const LABEL_RULES = ['button-name', 'link-name', 'label', 'input-button-name', 'select-name', 'aria-input-field-name', 'aria-toggle-field-name', 'aria-command-name', 'image-alt', 'role-img-alt', 'frame-title', 'aria-dialog-name'];

export interface A11yScope {
  /** Limit the check to this part of the page (a CSS selector), for an overlay that is open over the app. */
  within?: string;
  /** Parts of the page the check leaves out, with the reason they are out, so an exception is written down and not silent. */
  exclude?: readonly { selector: string; why: string }[];
}

const builder = (page: Page, scope: A11yScope): AxeBuilder => {
  let b = new AxeBuilder({ page }).withTags(AXE_TAGS);
  if (scope.within !== undefined) b = b.include(scope.within);
  for (const e of scope.exclude ?? []) b = b.exclude(e.selector);
  return b;
};

const describeNodes = (v: { id: string; nodes: { target: unknown[] }[] }): string => `${v.id}: ${v.nodes.map((n) => n.target.join(' ')).join(' | ')}`;

/** Every axe violation on the page (or the scope), as `rule: selector | selector`. Empty when it passes. */
export async function axeViolations(page: Page, scope: A11yScope = {}): Promise<string[]> {
  return (await builder(page, scope).analyze()).violations.map(describeNodes);
}

/** Controls that have no accessible name, as `rule: selector`. */
export async function labelProblems(page: Page, scope: A11yScope = {}): Promise<string[]> {
  const b = new AxeBuilder({ page }).withRules(LABEL_RULES);
  const scoped = scope.within === undefined ? b : b.include(scope.within);
  const excluded = (scope.exclude ?? []).reduce((acc, e) => acc.exclude(e.selector), scoped);
  return (await excluded.analyze()).violations.map(describeNodes);
}

interface Reach {
  candidates: number;
  unreached: string[];
  trapped: string | undefined;
}

/**
 * Walks the page with Tab, from the top, and reports the controls that Tab never lands on (a control a keyboard user needs
 * and cannot reach), controls that look clickable but cannot take focus, and a place where Tab stops moving while controls
 * remain (a trap). Controls with `tabindex="-1"` are left out on purpose: they are reached another way (arrow keys in a list,
 * a menu), which the section's own spec covers.
 */
export async function keyboardReach(page: Page, scope: A11yScope = {}): Promise<Reach & { clickableOnly: string[] }> {
  const root = scope.within ?? 'body';
  const excluded = (scope.exclude ?? []).map((e) => e.selector);
  const found = await page.evaluate(
    ({ root, excluded }) => {
      const base = document.querySelector(root);
      if (base === null) return { candidates: 0, names: [] as string[], stops: [] as number[], clickableOnly: [] as string[] };
      const visible = (el: Element): boolean => {
        const s = getComputedStyle(el);
        const r = el.getBoundingClientRect();
        return s.visibility !== 'hidden' && s.display !== 'none' && r.width > 0 && r.height > 0 && el.closest('[inert], [aria-hidden="true"], [hidden]') === null;
      };
      const out = (el: Element): boolean => excluded.some((x) => el.matches(x) || el.closest(x) !== null);
      const name = (el: Element): string => {
        const label = el.getAttribute('aria-label') ?? (el as HTMLElement).innerText?.trim().slice(0, 40) ?? '';
        return `${el.tagName.toLowerCase()}${el.id ? `#${el.id}` : ''}${label ? ` "${label}"` : ''}`;
      };
      const natively = 'a[href], button, input:not([type="hidden"]), select, textarea, summary, [contenteditable="true"], [tabindex]';
      const focusable = (el: Element): boolean =>
        el.matches(natively) && !(el as HTMLButtonElement).disabled && el.getAttribute('tabindex') !== '-1' && !(el.getAttribute('tabindex') ?? '').startsWith('-') && visible(el) && !out(el);
      const all = Array.from(base.querySelectorAll(natively)).filter(focusable);
      all.forEach((el, i) => el.setAttribute('data-a11y-reach', String(i)));
      // looks clickable, takes no focus, and nothing focusable is inside it or around it
      const clickableOnly = Array.from(base.querySelectorAll<HTMLElement>('*'))
        .filter((el) => visible(el) && !out(el) && getComputedStyle(el).cursor === 'pointer' && !el.matches(natively) && el.closest(natively) === null && el.querySelector(natively) === null && el.tagName !== 'LABEL' && !el.matches('option, [role="option"], [role="menuitem"], [role="tab"], [role="treeitem"]') && el.closest('[role="listbox"], [role="menu"], [role="tablist"], [role="tree"], label') === null)
        .filter((el) => el.children.length === 0 || (el.textContent ?? '').trim() !== '')
        .map(name);
      // A date or time field is one control with several Tab stops of its own (day, month, year, the picker button): staying on it
      // that long is how it works, not a trap. Everything else gets three.
      const stopsOf = (el: Element): number => (el instanceof HTMLInputElement && ['date', 'time', 'datetime-local', 'month', 'week'].includes(el.type) ? 8 : 3);
      return { candidates: all.length, names: all.map(name), stops: all.map(stopsOf), clickableOnly };
    },
    { root, excluded },
  );
  const seen = new Set<number>();
  let trapped: string | undefined;
  let stuck = 0;
  let last = -1;
  // axe analyzes in a page of its own, which in Firefox takes the window's focus: bring this page back, then put the focus
  // starting point at the top of the document, so the first Tab lands on the first control in every browser.
  await page.bringToFront();
  await page.evaluate(() => {
    (document.activeElement as HTMLElement | null)?.blur();
    const body = document.body;
    const had = body.getAttribute('tabindex');
    body.setAttribute('tabindex', '-1');
    body.focus({ preventScroll: true });
    if (had === null) body.removeAttribute('tabindex');
    else body.setAttribute('tabindex', had);
  });
  for (let i = 0; i < found.candidates * 2 + 10 && seen.size < found.candidates; i++) {
    await page.keyboard.press('Tab');
    const at = await page.evaluate(() => {
      const a = document.activeElement;
      const v = a?.getAttribute('data-a11y-reach');
      return v === null || v === undefined ? -1 : Number(v);
    });
    if (at >= 0) seen.add(at);
    stuck = at === last && at >= 0 ? stuck + 1 : 0;
    last = at;
    if (stuck >= (found.stops[at] ?? 3)) {
      trapped = found.names[at];
      break;
    }
  }
  await page.evaluate(() => document.querySelectorAll('[data-a11y-reach]').forEach((el) => el.removeAttribute('data-a11y-reach')));
  return { candidates: found.candidates, unreached: found.names.filter((_, i) => !seen.has(i)), trapped, clickableOnly: found.clickableOnly };
}

/** Every problem keyboardReach found, as sentences. Empty when a keyboard user can reach everything and is never trapped. */
export async function keyboardProblems(page: Page, scope: A11yScope = {}): Promise<string[]> {
  const r = await keyboardReach(page, scope);
  return [
    ...r.unreached.map((n) => `Tab never reaches ${n}`),
    ...(r.trapped === undefined ? [] : [`Tab is trapped on ${r.trapped}`]),
    ...r.clickableOnly.map((n) => `${n} looks clickable but cannot take keyboard focus`),
  ];
}

/** axe, labels and keyboard reach in one call: the baseline for a screen or an open overlay. `label` says which in a failure. */
export async function expectAccessible(page: Page, label: string, scope: A11yScope = {}): Promise<void> {
  expect(await axeViolations(page, scope), `${label}: axe (WCAG 2.2 AA)`).toEqual([]);
  expect(await labelProblems(page, scope), `${label}: accessible names`).toEqual([]);
  expect(await keyboardProblems(page, scope), `${label}: keyboard`).toEqual([]);
}

/** axe alone, for a state where only the page's markup changed (a theme, a long-text fixture). */
export async function expectNoAxeViolations(page: Page, label: string, scope: A11yScope = {}): Promise<void> {
  expect(await axeViolations(page, scope), `${label}: axe (WCAG 2.2 AA)`).toEqual([]);
}
