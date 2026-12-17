// Expiry (F12 T020, AC-F12-4.2): a credential that ends within 14 days is a warning on the source, and a Critical system item when
// pull requests depend on it. Pure over a clock. The platform's date wins over the one the user recorded, because the platform is
// the one that knows; a recorded date stands in where the platform says nothing (Azure DevOps PATs).

export const EXPIRY_WARN_DAYS = 14;
export const DAY_MS = 86_400_000;

export type ExpiryState = 'none' | 'ok' | 'expiring' | 'expired';

export interface ExpiryFinding {
  state: ExpiryState;
  /** The date that decided it, UTC ms. Absent when none is known. */
  expiresAt?: number;
  /** Whole days left, rounded up: 1 means "within a day". Absent when none is known or it has passed. */
  daysLeft?: number;
}

export interface ExpiryDates {
  /** What the platform reported on the last Test or use. */
  platform?: number | null;
  /** What the user recorded on the reference. */
  recorded?: number | null;
}

export function expiryOf(dates: ExpiryDates, now: number): ExpiryFinding {
  const at = dates.platform ?? dates.recorded ?? undefined;
  if (at === undefined || !Number.isFinite(at)) return { state: 'none' };
  if (at <= now) return { state: 'expired', expiresAt: at };
  const daysLeft = Math.ceil((at - now) / DAY_MS);
  return { state: daysLeft <= EXPIRY_WARN_DAYS ? 'expiring' : 'ok', expiresAt: at, daysLeft };
}
