import { useEffect, useState } from 'react';
import { webHostOf, type ApiClient } from '@prdash/shared';

/**
 * The web hosts of the configured sources, for "Open in" (#839): a link to any other host renders nothing. Read again each time the
 * place changes (Settings is where a source is added or removed), and `undefined` until the first read, when there is no source to
 * check against, and when the read fails: the component then applies only its http(s) check, so a slow or failed read never hides a link.
 */
export function useConfiguredHosts(api: ApiClient, enabled: boolean, tab: string): readonly string[] | undefined {
  const [hosts, setHosts] = useState<readonly string[] | undefined>(undefined);
  useEffect(() => {
    if (!enabled) return undefined;
    let current = true;
    // Started in a promise, so an api without the call (a test's stand-in) is a failed read, never a throw in the effect.
    Promise.resolve()
      .then(() => api.sources())
      .then((r) => {
        if (!current) return;
        const found = [...new Set(r.sources.map((s) => webHostOf(s)).filter((h): h is string => h !== undefined))];
        setHosts(found.length === 0 ? undefined : found);
      })
      .catch(() => {
        if (current) setHosts(undefined);
      });
    return () => {
      current = false;
    };
  }, [api, enabled, tab]);
  return enabled ? hosts : undefined;
}
