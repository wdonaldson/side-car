import { openInPlatform, type NamedPlatform } from '@prdash/shared';
import { Icon } from './Icon.js';
import { Tooltip } from './Tooltip.js';
import './ui.css';

export interface OpenInPlatformProps {
  platform: NamedPlatform;
  /** The pull request's page on the platform. */
  href: string;
  /** Icon only, for dense rows: the name stays on the link for assistive technology and shows as a tooltip. */
  compact?: boolean;
}

/**
 * The one way to leave the app for the platform's own page, and the one place for it: the right end of a screen's
 * header row, always a ghost link with the external icon (UX-24). A link, not a button, because it goes somewhere.
 */
export function OpenInPlatform({ platform, href, compact = false }: OpenInPlatformProps) {
  const name = openInPlatform(platform);
  const link = (
    <a className="ui-btn ui-btn--ghost ui-open-in" href={href} target="_blank" rel="noopener noreferrer" aria-label={compact ? name : undefined} data-testid="open-in-platform">
      <Icon name="external" />
      {compact ? null : name}
    </a>
  );
  return compact ? <Tooltip content={name}>{link}</Tooltip> : link;
}
