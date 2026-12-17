const TABBABLE = [
  "a[href]",
  "button:not([disabled])",
  'input:not([disabled]):not([type="hidden"])',
  "select:not([disabled])",
  "textarea:not([disabled])",
  "summary",
  '[tabindex]:not([tabindex="-1"])',
].join(",");

/** Tabbable elements inside a container, in DOM order, skipping hidden and inert subtrees. */
export function focusableIn(root: HTMLElement): HTMLElement[] {
  return [...root.querySelectorAll<HTMLElement>(TABBABLE)].filter(
    (el) =>
      el.closest("[hidden], [inert]") === null &&
      el.getAttribute("tabindex") !== "-1",
  );
}

/**
 * Where a Tab press sends focus inside a trapped container: the next (or, with Shift, previous) tabbable element,
 * wrapping at the ends, and the first or last one when focus is outside. Used by Sheet's focus trap, which steps
 * focus itself: Safari's own Tab skips buttons by default and would drop focus on the page behind the sheet. With
 * nothing tabbable inside, focus stays on the container.
 */
export function trapTarget(
  root: HTMLElement,
  active: Element | null,
  shift: boolean,
): HTMLElement {
  const items = focusableIn(root);
  const first = items[0];
  const last = items[items.length - 1];
  if (first === undefined || last === undefined) return root;
  const at = active instanceof HTMLElement ? items.indexOf(active) : -1;
  if (at < 0) return shift ? last : first;
  return items[(at + (shift ? items.length - 1 : 1)) % items.length] ?? first;
}

/**
 * Safari does not focus a button when it is clicked: focus lands on the nearest focusable ancestor (the page's
 * `main`, which has tabindex -1) or on the body, so after a click on the control that opens a sheet or a drawer
 * `document.activeElement` is not the opener and focus could not go back to it on close. The last control pressed with
 * a pointer stands in for it. It is forgotten as soon as a control takes focus or a key is pressed, so a panel opened
 * later from the keyboard never returns focus to a stale control.
 */
let pressed: HTMLElement | null = null;

const CONTROL =
  'button, a[href], summary, input, select, textarea, [role="button"], [role="menuitem"], [role="option"], [tabindex]:not([tabindex="-1"])';

const isControl = (el: Element | null): el is HTMLElement =>
  el instanceof HTMLElement && el.matches(CONTROL);

if (typeof document !== "undefined") {
  document.addEventListener(
    "pointerdown",
    (e) => {
      const hit =
        e.target instanceof Element
          ? e.target.closest<HTMLElement>(CONTROL)
          : null;
      pressed = hit !== null && hit.closest("[disabled]") === null ? hit : null;
    },
    true,
  );
  document.addEventListener("keydown", () => (pressed = null), true);
  document.addEventListener(
    "focusin",
    (e) => {
      if (isControl(e.target instanceof Element ? e.target : null))
        pressed = null;
    },
    true,
  );
}

/**
 * The control a panel opened from, to give focus back to when it closes: the focused control, or, where the browser
 * left focus on the body or a container after a click, the control that was just pressed.
 */
export function currentOpener(): HTMLElement | null {
  const active = document.activeElement;
  if (isControl(active)) return active;
  if (pressed !== null && pressed.isConnected) return pressed;
  return active instanceof HTMLElement ? active : null;
}

/**
 * Safari's own Tab, unless the user turns on "Press Tab to highlight each item", reaches only form fields and skips
 * links and buttons (WebKit does the same under test), so a keyboard user could not reach most of the app. A control
 * with an explicit `tabindex="0"` is reached in every engine, so every link, button, summary and role=button gets one
 * here, in document order, which is the reading order. It changes nothing in Chromium and Firefox. Controls that
 * already carry a tabindex (a roving -1) and disabled ones are left alone. It covers what is on the page now and
 * everything added later; the returned function stops it (it does not take the attributes off again).
 */
const NEEDS_STOP =
  'a[href]:not([tabindex]), button:not([disabled]):not([tabindex]), summary:not([tabindex]), [role="button"]:not([tabindex])';

export function manageTabOrder(root: ParentNode = document.body): () => void {
  const mark = (el: Element) => {
    if (el.matches(NEEDS_STOP)) el.setAttribute("tabindex", "0");
  };
  const markWithin = (node: ParentNode & Element) => {
    mark(node);
    node.querySelectorAll(NEEDS_STOP).forEach(mark);
  };
  root.querySelectorAll(NEEDS_STOP).forEach(mark);
  const observer = new MutationObserver((records) => {
    for (const record of records) {
      if (record.type === "attributes") mark(record.target as Element);
      record.addedNodes.forEach((n) => {
        if (n instanceof Element) markWithin(n);
      });
    }
  });
  // A button enabled later, or a link given its href later, becomes a control then.
  observer.observe(root, { childList: true, subtree: true, attributes: true, attributeFilter: ["disabled", "href", "role"] });
  return () => observer.disconnect();
}
