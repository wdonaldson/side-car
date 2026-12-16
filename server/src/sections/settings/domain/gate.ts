// The background gate (#152): unattended platform calls and auto-review starts run only inside the active window.
// The gate remembers, per scope, whether it has refused, so the first allowed call after a gap says `catchUp` once.
// That memory is in the process: after a restart the scheduler's start-up sync is the catch-up.

import type { BackgroundGate, GateDecision, Principal, ScopeRef } from '@prdash/contracts';
import { isActive, nextChange } from './active-window.js';
import type { TimeModel } from './time.js';

/** Turns a stream of yes and no answers into "catch up once when it turns yes again". */
export function createCatchUpTracker(): { record(scopeKey: string, allowed: boolean): boolean } {
  const refused = new Set<string>();
  return {
    record(scopeKey, allowed) {
      if (!allowed) {
        refused.add(scopeKey);
        return false;
      }
      return refused.delete(scopeKey);
    },
  };
}

/** The real gate: the window in force at the scope, from the cascade. `principal` is the local user the worker acts for. */
export function createBackgroundGate(deps: { time: TimeModel; principal: Principal }): BackgroundGate {
  const tracker = createCatchUpTracker();
  return {
    async allow(now: number, scope: ScopeRef): Promise<GateDecision> {
      const { window } = await deps.time.activeWindow(scope, deps.principal);
      if (isActive(now, window)) return { allowed: true, catchUp: tracker.record(scope.key, true) };
      tracker.record(scope.key, false);
      const change = nextChange(now, window);
      return { allowed: false, reason: 'outside-active-hours', until: change?.becomes === 'active' ? change.at : undefined };
    },
  };
}

export interface FakeGate extends BackgroundGate {
  /** Every question asked, in order. */
  readonly calls: { now: number; scope: ScopeRef }[];
  /** Let work through from now on (the first call after a closed spell reports `catchUp`). */
  open(): void;
  /** Refuse from now on; `until` is what the refusal reports. */
  close(until?: number): void;
}

/** For tests of the worker and scheduler: a gate you open and close by hand, with the same catch-up behaviour. */
export function createFakeGate(initial: 'open' | 'closed' = 'open'): FakeGate {
  const tracker = createCatchUpTracker();
  const calls: { now: number; scope: ScopeRef }[] = [];
  let state: { open: true } | { open: false; until: number | undefined } = initial === 'open' ? { open: true } : { open: false, until: undefined };
  return {
    calls,
    open: () => void (state = { open: true }),
    close: (until) => void (state = { open: false, until }),
    allow(now, scope) {
      calls.push({ now, scope });
      if (state.open) return Promise.resolve({ allowed: true, catchUp: tracker.record(scope.key, true) });
      tracker.record(scope.key, false);
      return Promise.resolve({ allowed: false, reason: 'outside-active-hours', until: state.until });
    },
  };
}
