/** The theme choice: follow the system, or force light or dark. It is a preference of this browser, kept in its own storage. */
export type ThemeChoice = 'system' | 'light' | 'dark';
export const THEME_CHOICES: readonly ThemeChoice[] = ['system', 'light', 'dark'];
export const THEME_LABEL: Readonly<Record<ThemeChoice, string>> = { system: 'System', light: 'Light', dark: 'Dark' };

export type ThemeStore = Pick<Storage, 'getItem' | 'setItem'>;
const KEY = 'prdash.theme';

export function readTheme(store: ThemeStore | null): ThemeChoice {
  try {
    const v = store?.getItem(KEY) ?? null;
    return v === 'light' || v === 'dark' ? v : 'system';
  } catch {
    return 'system';
  }
}

export function writeTheme(store: ThemeStore | null, choice: ThemeChoice): void {
  try {
    store?.setItem(KEY, choice);
  } catch {
    // Storage may be blocked; the choice then lasts for this visit only.
  }
}

/** `system` removes the attribute, so the page follows `prefers-color-scheme`. */
export function applyTheme(choice: ThemeChoice, root: HTMLElement = document.documentElement): void {
  if (choice === 'system') Reflect.deleteProperty(root.dataset, 'theme');
  else root.dataset['theme'] = choice;
}

export function browserStore(): ThemeStore | null {
  try {
    return window.localStorage;
  } catch {
    return null;
  }
}
