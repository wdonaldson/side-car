/**
 * The active-hours gate (owner decision on #152): unattended platform calls and auto-review starts happen only inside
 * the window (default US Eastern, Mon to Fri, 06:00 to 20:00). The settings section implements this port; until it
 * lands the default allows everything. Manual actions never go through the gate. A run already started finishes.
 */
export interface GateScope { source?: string; project?: string; repo?: string }

export interface GateDecision {
  allowed: boolean;
  /** When the answer next changes (epoch ms): when the window opens if closed, closes if open. Null when it never does. */
  nextChangeAt: number | null;
}

export interface BackgroundGate {
  allow(now: number, scope: GateScope): GateDecision;
}

export const alwaysAllow: BackgroundGate = { allow: () => ({ allowed: true, nextChangeAt: null }) };
