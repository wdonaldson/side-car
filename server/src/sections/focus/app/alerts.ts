import { expiringCredentials } from '../../credentials/index.js';
import type { SystemAlertItem } from '../domain/build.js';

/** Where a credential alert sends the user: Settings, Credentials (T019 registers the panel). */
export const CREDENTIALS_LINK = '#tab=settings&scope=global&stab=credentials';

/** The prefix of a credential alert's id, which a hide names as `alert:credential:<id>`. */
export const CREDENTIAL_ALERT_PREFIX = 'credential:';

/**
 * The expiring-credential Critical system item (F12 T034, AC-F12-4.2, AC-F03-1.8): one per credential that ends within the warning
 * window or has ended, and that open pull requests were read with. A credential nothing depends on is not Critical; Settings still
 * warns about it. The text names the credential by the name the user gave it and says when; it never holds a token or where one is kept.
 * Levels: ended or within 3 days is Now, within 7 days Today, otherwise Soon.
 */
export function credentialAlerts(credentials: Parameters<typeof expiringCredentials>[0]): (now: number) => Promise<SystemAlertItem[]> {
  return async (now) =>
    (await expiringCredentials(credentials, now))
      .filter((c) => c.critical)
      .map((c) => {
        const left = c.state === 'expired' || c.daysLeft === undefined ? 0 : c.daysLeft;
        return {
          id: `${CREDENTIAL_ALERT_PREFIX}${c.credentialId}`,
          label: c.state === 'expired' ? `The ${c.name} credential has expired` : `The ${c.name} credential expires in ${String(left)} ${left === 1 ? 'day' : 'days'}`,
          level: left <= 3 ? ('now' as const) : left <= 7 ? ('today' as const) : ('soon' as const),
          link: CREDENTIALS_LINK,
        };
      });
}
