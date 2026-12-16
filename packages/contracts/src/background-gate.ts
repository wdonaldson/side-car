// The background gate: asked before any unattended platform call or auto-review start. Section: settings (active hours,
// #152). Manual actions never pass through it: opening the app, a manual refresh, running a review or posting work at any
// time. A run that has already started finishes; the gate only decides whether to begin.

import type { ScopeRef } from './settings.js';

export const BACKGROUND_GATE_CONTRACT_VERSION = '1.0.0';

export type GateDecision =
  | {
      allowed: true;
      /**
       * True on the first allowed call after one or more refusals for this scope: the window has just opened, so run one
       * catch-up sync, not one per missed tick. Never true on a scope's first call.
       */
      catchUp: boolean;
    }
  | {
      allowed: false;
      reason: 'outside-active-hours';
      /** When the window next opens (UTC ms), or undefined if it never will. Sleep until then. */
      until: number | undefined;
    };

export interface BackgroundGate {
  /**
   * May the worker start unattended work for `scope` at `now`? The scope is the narrowest one the work belongs to (a
   * source for a poll, a repo for an auto-review), so a repo with its own window is held to it.
   */
  allow(now: number, scope: ScopeRef): Promise<GateDecision>;
}
