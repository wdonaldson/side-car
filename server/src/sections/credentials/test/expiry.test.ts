import { describe, expect, it } from 'vitest';
import { DAY_MS, expiryOf } from '../domain/expiry.js';

// F12 T020 (AC-F12-4.2): the 14-day rule on a fixed clock, and which date decides.
const NOW = Date.UTC(2026, 11, 17, 12);
const in_ = (days: number): number => NOW + days * DAY_MS;

describe('expiryOf @AC-F12-4.2', () => {
  it.each([
    [15, 'ok', 15],
    [14, 'expiring', 14],
    [13.5, 'expiring', 14],
    [1, 'expiring', 1],
    [0.2, 'expiring', 1],
  ])('%s days away is %s (%s days left)', (days, state, left) => {
    expect(expiryOf({ recorded: in_(days) }, NOW)).toEqual({ state, expiresAt: in_(days), daysLeft: left });
  });
  it('is expired at the moment it ends and after', () => {
    expect(expiryOf({ recorded: NOW }, NOW)).toEqual({ state: 'expired', expiresAt: NOW });
    expect(expiryOf({ platform: in_(-3) }, NOW)).toEqual({ state: 'expired', expiresAt: in_(-3) });
  });
  it('says nothing is known when no date is', () => {
    expect(expiryOf({}, NOW)).toEqual({ state: 'none' });
    expect(expiryOf({ platform: null, recorded: null }, NOW)).toEqual({ state: 'none' });
  });
  it('lets the platform\'s date win over the recorded one, either way round', () => {
    expect(expiryOf({ platform: in_(40), recorded: in_(3) }, NOW)).toMatchObject({ state: 'ok', expiresAt: in_(40) });
    expect(expiryOf({ platform: in_(3), recorded: in_(40) }, NOW)).toMatchObject({ state: 'expiring', expiresAt: in_(3) });
  });
  it('uses the recorded date where the platform says nothing', () => {
    expect(expiryOf({ platform: null, recorded: in_(5) }, NOW)).toMatchObject({ state: 'expiring', daysLeft: 5 });
  });
});
