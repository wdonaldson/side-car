import { useEffect } from 'react';
import { SAMPLE_HOST } from './sample-mode.js';

/** Links to a platform in sample data go nowhere (their hosts are made up): they are left as they are on the page and do nothing. */
export function useSampleLinkBlock(on: boolean): void {
  useEffect(() => {
    if (!on) return undefined;
    const block = (e: MouseEvent): void => {
      const a = (e.target as Element | null)?.closest?.('a[href]');
      if (a === null || a === undefined) return;
      try {
        if (SAMPLE_HOST.test(new URL((a as HTMLAnchorElement).href).hostname)) e.preventDefault();
      } catch {
        // not a URL: nothing to block
      }
    };
    document.addEventListener('click', block, true);
    document.addEventListener('auxclick', block, true);
    return () => {
      document.removeEventListener('click', block, true);
      document.removeEventListener('auxclick', block, true);
    };
  }, [on]);
}
