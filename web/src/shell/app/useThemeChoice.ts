import { useCallback, useEffect, useRef, useState } from 'react';
import { applyTheme, browserStore, readTheme, writeTheme, type ThemeChoice } from './theme.js';

/** The theme choice (Light, Dark, System): read from the browser's storage, applied to the page, and written when the user chooses. */
export function useThemeChoice(): { theme: ThemeChoice; chooseTheme: (choice: ThemeChoice) => void } {
  const [theme, setTheme] = useState<ThemeChoice>(() => readTheme(browserStore()));

  // The system choice is the page's own default, so it is only written when the user changes it (or has chosen light/dark).
  const themeTouched = useRef(theme !== 'system');
  useEffect(() => {
    if (theme !== 'system') themeTouched.current = true;
    if (themeTouched.current) applyTheme(theme);
  }, [theme]);
  const chooseTheme = useCallback((choice: ThemeChoice) => {
    writeTheme(browserStore(), choice);
    setTheme(choice);
  }, []);
  return { theme, chooseTheme };
}
