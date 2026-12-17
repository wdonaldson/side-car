import { describe, expect, it } from 'vitest';
import { createRegistrations } from '../src/registrations.js';

// F03 T008: the five Focus reasons are registered, one line each, in tile order, and the three Focus settings are keys.
describe('the Focus registrations', () => {
  it('registers the five reasons in tile order, and the three settings', async () => {
    const { focusReasons, settingKeys } = await createRegistrations({});
    expect(focusReasons.list().map((r) => r.id)).toEqual(['requested', 'raised', 'owner', 'mentioned', 'yours']);
    for (const key of ['focus.criticalWarnAt', 'focus.reviewSlotCap', 'focus.morningHour']) expect(settingKeys.get(key), key).toBeDefined();
  });
});
