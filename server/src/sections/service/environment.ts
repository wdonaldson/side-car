import { execFile } from 'node:child_process';
import { promisify } from 'node:util';

/**
 * What the worker may ask the machine about power and network (ADR-0009, owner decision 16). A port: the macOS reader
 * below, a fake for tests, and "not detected" everywhere else. Nothing here changes the machine; it only reads.
 */
export interface PowerState {
  detected: boolean;
  /** True on battery power; null when not detected. */
  onBattery: boolean | null;
  /** Battery charge 0-100; null when there is no battery or it is not detected. */
  percent: number | null;
}

export interface NetworkState {
  detected: boolean;
  /** True when the OS or a known sign says the connection is metered; null when not detected. */
  metered: boolean | null;
  why?: string;
}

export interface HostEnvironment {
  power(): Promise<PowerState>;
  network(): Promise<NetworkState>;
}

/**
 * The launcher environment variable that switches host reading off: `none` and nothing reads the machine, so power and
 * network are "not detected" and no hold is ever applied. The test runner sets it for every project (vitest.config.ts), so a
 * test never depends on whether the laptop it runs on is on battery (#212); a test that wants a state injects a fake
 * environment. Read in the worker's launcher (`bin/worker.ts`), the one place that builds the real reader.
 */
export const HOST_ENVIRONMENT_VAR = 'PRDASH_HOST_ENVIRONMENT';

export type Exec = (cmd: string, args: readonly string[]) => Promise<string>;

const run = promisify(execFile);
const realExec: Exec = async (cmd, args) => (await run(cmd, [...args], { timeout: 5_000, env: { LC_ALL: 'C', PATH: '/usr/bin:/bin:/usr/sbin:/sbin' } })).stdout;

const NOT_DETECTED_POWER: PowerState = { detected: false, onBattery: null, percent: null };
const NOT_DETECTED_NETWORK: NetworkState = { detected: false, metered: null };

/** `pmset -g batt`: "Now drawing from 'Battery Power'" or 'AC Power', and a line with the charge when there is a battery. */
export function parsePmset(text: string): PowerState {
  const source = /Now drawing from '([^']+)'/.exec(text)?.[1];
  if (source === undefined) return NOT_DETECTED_POWER;
  const percent = /(\d{1,3})%/.exec(text)?.[1];
  return { detected: true, onBattery: /battery/i.test(source), percent: percent === undefined ? null : Math.min(100, Number(percent)) };
}

export const parseDefaultGateway = (text: string): string | undefined => /gateway:\s*(\S+)/.exec(text)?.[1];

/** An iPhone Personal Hotspot hands out 172.20.10.0/28 addresses and is its own gateway. macOS has no command for "metered". */
const HOTSPOT_PREFIX = '172.20.10.';

export function createMacEnvironment(deps: { exec?: Exec } = {}): HostEnvironment {
  const exec = deps.exec ?? realExec;
  return {
    async power() {
      try {
        return parsePmset(await exec('pmset', ['-g', 'batt']));
      } catch {
        return NOT_DETECTED_POWER;
      }
    },
    async network() {
      try {
        const gateway = parseDefaultGateway(await exec('route', ['-n', 'get', 'default']));
        if (gateway === undefined) return NOT_DETECTED_NETWORK;
        return gateway.startsWith(HOTSPOT_PREFIX) ? { detected: true, metered: true, why: 'an iPhone Personal Hotspot' } : { detected: true, metered: false };
      } catch {
        return NOT_DETECTED_NETWORK;
      }
    },
  };
}

/** Everything but macOS: says so honestly. The manual "treat the network as metered" setting still works. */
export const notDetectedEnvironment: HostEnvironment = {
  power: () => Promise.resolve(NOT_DETECTED_POWER),
  network: () => Promise.resolve(NOT_DETECTED_NETWORK),
};

export const detectEnvironment = (platform: NodeJS.Platform = process.platform): HostEnvironment => (platform === 'darwin' ? createMacEnvironment() : notDetectedEnvironment);

/** The reader for a launcher's environment: the host's, unless `PRDASH_HOST_ENVIRONMENT=none` says not to read it. */
export const hostEnvironmentFrom = (env: Readonly<Record<string, string | undefined>>, platform: NodeJS.Platform = process.platform): HostEnvironment =>
  env[HOST_ENVIRONMENT_VAR] === 'none' ? notDetectedEnvironment : detectEnvironment(platform);

export interface FakeEnvironment extends HostEnvironment {
  setPower(p: PowerState): void;
  setNetwork(n: NetworkState): void;
  /** How many times each was asked. */
  readonly calls: { power: number; network: number };
}

/** AC power and an ordinary network until a test says otherwise. */
export function createFakeEnvironment(): FakeEnvironment {
  let p: PowerState = { detected: true, onBattery: false, percent: 100 };
  let n: NetworkState = { detected: true, metered: false };
  const calls = { power: 0, network: 0 };
  return {
    power: () => {
      calls.power++;
      return Promise.resolve(p);
    },
    network: () => {
      calls.network++;
      return Promise.resolve(n);
    },
    setPower: (x) => void (p = x),
    setNetwork: (x) => void (n = x),
    calls,
  };
}
