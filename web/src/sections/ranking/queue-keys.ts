// The Full queue's key table (F02 T018, FR-008, owner decision 4): `j k enter n a r s x g f h` as one table. The footer
// hints, the `?` list and the key handler all read it (through `screenKeys()` and `keyFor()`), so what the screen says
// and what it does cannot drift apart. `/` is the shell's (it focuses the top-bar search). A key whose feature has not
// arrived is listed, disabled, with the reason; pressing it does nothing.

import { ACTIONS_ARRIVE_WITH, type ScreenKey } from '@prdash/shared';

export type QueueKeyAction =
  /** `j` and `k` move the selection and Enter opens it: the list handles these itself. */
  | 'list'
  | 'next'
  | 'focus'
  | 'health'
  /** A key whose feature has not arrived: ignored. */
  | 'blocked';

export interface QueueKey {
  /** As shown in the footer and the `?` list. */
  keys: string;
  /** The characters that press it (lower case; Enter is "enter"). */
  press: readonly string[];
  label: string;
  action: QueueKeyAction;
  /** Why the key does nothing yet; set means disabled. */
  disabled?: string;
  /** Shown in the footer hints too. */
  hint?: boolean;
}

export const QUEUE_KEYS: readonly QueueKey[] = [
  { keys: 'j / k', press: ['j', 'k'], label: 'Next and previous card', action: 'list' },
  { keys: 'Enter', press: ['enter'], label: 'Open the selected PR', action: 'list' },
  { keys: 'n', press: ['n'], label: 'Next PR', action: 'next', hint: true },
  { keys: 'f', press: ['f'], label: 'Go to Focus', action: 'focus' },
  { keys: 'h', press: ['h'], label: 'Go to Team health', action: 'health' },
  { keys: 'a', press: ['a'], label: 'Approve', action: 'blocked', disabled: ACTIONS_ARRIVE_WITH, hint: true },
  { keys: 'r', press: ['r'], label: 'Request changes', action: 'blocked', disabled: ACTIONS_ARRIVE_WITH, hint: true },
  { keys: 's', press: ['s'], label: 'Snooze', action: 'blocked', disabled: ACTIONS_ARRIVE_WITH, hint: true },
  { keys: 'x', press: ['x'], label: 'Select', action: 'blocked', disabled: 'arrives with bulk actions', hint: true },
  { keys: 'g', press: ['g'], label: 'Group by', action: 'blocked', disabled: 'arrives with grouping', hint: true },
];

/** The shell's form of the table: what it lists in the `?` sheet and the footer. */
export const screenKeys = (): ScreenKey[] =>
  QUEUE_KEYS.map((k) => ({ keys: k.keys, label: k.label, ...(k.hint === true ? { hint: true } : {}), ...(k.disabled === undefined ? {} : { disabled: k.disabled }) }));

export interface KeyInput {
  key: string;
  ctrlKey: boolean;
  metaKey: boolean;
  altKey: boolean;
}

/** The row a key press means, or undefined: a key that is not listed, or one with Ctrl, Alt or Cmd held (the browser's). */
export function keyFor(e: KeyInput): QueueKey | undefined {
  if (e.ctrlKey || e.metaKey || e.altKey) return undefined;
  const k = e.key.toLowerCase();
  return QUEUE_KEYS.find((row) => row.press.includes(k));
}
