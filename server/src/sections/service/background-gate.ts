import type { BackgroundGate } from '@prdash/contracts';

/**
 * The active-hours gate (owner decision on #152) is `BackgroundGate` in @prdash/contracts; the settings section
 * implements it. Until the composition root passes the real one, the worker's default allows everything.
 */
export const alwaysOpen: BackgroundGate = { allow: () => Promise.resolve({ allowed: true, catchUp: false }) };
