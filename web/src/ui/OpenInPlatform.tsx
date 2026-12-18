import { createContext, useContext, type ReactNode } from 'react';
import { openInPlatform, safeHref, type NamedPlatform } from '@prdash/shared';
import { Icon } from './Icon.js';
import { Tooltip } from './Tooltip.js';
import './ui.css';

const ConfiguredHosts = createContext<readonly string[] | undefined>(undefined);

/**
 * The web hosts of the configured sources (`webHostOf`), for every {@link OpenInPlatform} below. With a list, a link to any other host renders
 * nothing. Leave it out (or pass `undefined`) while the sources are not read, in stories, and in tests: the http(s) check alone applies then.
 */
export function OpenInHosts({ hosts, children }: { hosts: readonly string[] | undefined; children: ReactNode }) {
  return <ConfiguredHosts.Provider value={hosts}>{children}</ConfiguredHosts.Provider>;
}

export interface OpenInPlatformProps {
  platform: NamedPlatform;
  /** The pull request's page on the platform. Anything that is not an http or https address is refused: the component renders nothing. */
  href: string;
  /** The host the source is configured for (`github.com`, `dev.azure.com`). When given, an address on any other host is refused too; it overrides {@link OpenInHosts}. */
  host?: string;
  /** Icon only, for dense rows: the name stays on the link for assistive technology and shows as a tooltip. */
  compact?: boolean;
}

/**
 * The one way to leave the app for the platform's own page, and the one place for it: the right end of a screen's
 * header row, always a ghost link with the external icon (UX-24). A link, not a button, because it goes somewhere.
 *
 * PR content is hostile input, so the component does not trust its caller: the address must be http or https (`safeHref`), and on
 * a configured source's host once the shell has read them; otherwise there is no link at all, never a `javascript:` or `data:` one.
 */
export function OpenInPlatform({ platform, href: given, host, compact = false }: OpenInPlatformProps) {
  const configured = useContext(ConfiguredHosts);
  const href = safeHref(given);
  if (href === undefined) return null;
  const allowed = host !== undefined ? [host.toLowerCase()] : configured?.map((h) => h.toLowerCase());
  if (allowed !== undefined && !allowed.includes(new URL(href).hostname.toLowerCase())) return null;
  const name = openInPlatform(platform);
  const link = (
    <a className="ui-btn ui-btn--ghost ui-open-in" href={href} target="_blank" rel="noopener noreferrer" aria-label={compact ? name : undefined} data-testid="open-in-platform">
      <Icon name="external" />
      {compact ? null : name}
    </a>
  );
  return compact ? <Tooltip content={name}>{link}</Tooltip> : link;
}
