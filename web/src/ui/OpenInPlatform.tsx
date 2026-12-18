import { openInPlatform, safeHref, type NamedPlatform } from '@prdash/shared';
import { Icon } from './Icon.js';
import { Tooltip } from './Tooltip.js';
import './ui.css';

export interface OpenInPlatformProps {
  platform: NamedPlatform;
  /** The pull request's page on the platform. Anything that is not an http or https address is refused: the component renders nothing. */
  href: string;
  /** The host the source is configured for (`github.com`, `dev.azure.com`). When given, an address on any other host is refused too. */
  host?: string;
  /** Icon only, for dense rows: the name stays on the link for assistive technology and shows as a tooltip. */
  compact?: boolean;
}

/**
 * The one way to leave the app for the platform's own page, and the one place for it: the right end of a screen's
 * header row, always a ghost link with the external icon (UX-24). A link, not a button, because it goes somewhere.
 *
 * PR content is hostile input, so the component does not trust its caller: the address must be http or https (`safeHref`), and on
 * the source's host when one is given; otherwise there is no link at all, never a `javascript:` or `data:` one.
 */
export function OpenInPlatform({ platform, href: given, host, compact = false }: OpenInPlatformProps) {
  const href = safeHref(given);
  if (href === undefined || (host !== undefined && new URL(href).hostname.toLowerCase() !== host.toLowerCase())) return null;
  const name = openInPlatform(platform);
  const link = (
    <a className="ui-btn ui-btn--ghost ui-open-in" href={href} target="_blank" rel="noopener noreferrer" aria-label={compact ? name : undefined} data-testid="open-in-platform">
      <Icon name="external" />
      {compact ? null : name}
    </a>
  );
  return compact ? <Tooltip content={name}>{link}</Tooltip> : link;
}
