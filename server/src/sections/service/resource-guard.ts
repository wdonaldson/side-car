import type { HostEnvironment } from './environment.js';

/**
 * Battery and metered-network pause (ADR-0009, owner decision 16). Unattended work stops being leased on battery power and
 * on a metered network; running jobs finish, unless the battery is below 15%. What the OS cannot report is not guessed at:
 * the user's own "treat this network as metered" setting is the way to say it.
 */
export interface ResourcePolicy {
  pauseOnBattery: boolean;
  pauseOnMetered: boolean;
  /** The manual toggle, for the systems that cannot say. */
  treatNetworkAsMetered: boolean;
}

export type ResourceHold = { hold: null } | { hold: 'battery' | 'metered'; detail: string; cancelRunning: boolean };

export interface ResourceGuard {
  check(): Promise<ResourceHold>;
}

export const LOW_BATTERY_PERCENT = 15;

export interface ResourceGuardDeps {
  environment: HostEnvironment;
  /** Read at each check, so a changed setting applies at the next one. */
  policy: () => Promise<ResourcePolicy>;
  now: () => number;
  /** The machine is asked at most this often (a `pmset` per second would be rude). */
  ttlMs?: number;
}

export function createResourceGuard(deps: ResourceGuardDeps): ResourceGuard {
  const ttl = deps.ttlMs ?? 30_000;
  let at = Number.NEGATIVE_INFINITY;
  let cached: { power: Awaited<ReturnType<HostEnvironment['power']>>; network: Awaited<ReturnType<HostEnvironment['network']>> } | undefined;

  return {
    async check() {
      const policy = await deps.policy();
      if (cached === undefined || deps.now() - at >= ttl) {
        const [power, network] = await Promise.all([deps.environment.power(), deps.environment.network()]);
        cached = { power, network };
        at = deps.now();
      }
      const { power, network } = cached;
      if (policy.pauseOnBattery && power.detected && power.onBattery === true) {
        const low = power.percent !== null && power.percent < LOW_BATTERY_PERCENT;
        const level = power.percent === null ? '' : ` (${power.percent}%)`;
        return { hold: 'battery', detail: `Paused on battery power${level}${low ? `: below ${LOW_BATTERY_PERCENT}%, so running reviews are stopped too` : ''}`, cancelRunning: low };
      }
      if (policy.pauseOnMetered) {
        if (policy.treatNetworkAsMetered) return { hold: 'metered', detail: 'Paused: you told PR Review Dash to treat this network as metered', cancelRunning: false };
        if (network.detected && network.metered === true) return { hold: 'metered', detail: `Paused on a metered network${network.why === undefined ? '' : ` (${network.why})`}`, cancelRunning: false };
      }
      return { hold: null };
    },
  };
}
