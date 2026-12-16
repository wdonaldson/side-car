import { describe, expect, it } from 'vitest';
import { createFakeEnvironment, createMacEnvironment, parsePmset, parseDefaultGateway, type Exec } from '../environment.js';
import { createResourceGuard, type ResourcePolicy } from '../resource-guard.js';

// ADR-0009 (owner decision 16): unattended work pauses on battery and on a metered network where the OS says so; running jobs
// finish unless the battery is below 15%. macOS is read through `pmset` and the default route; every other system says
// "not detected", and the manual "treat my network as metered" setting is the way to say it.

const PMSET_BATTERY = `Now drawing from 'Battery Power'
 -InternalBattery-0 (id=1234567)\t62%; discharging; 3:40 remaining present: true
`;
const PMSET_AC_CHARGING = `Now drawing from 'AC Power'
 -InternalBattery-0 (id=1234567)\t41%; charging; 1:10 remaining present: true
`;
const PMSET_DESKTOP = `Now drawing from 'AC Power'
`;

describe('reading pmset', () => {
  it('knows battery power and the percentage', () => {
    expect(parsePmset(PMSET_BATTERY)).toEqual({ detected: true, onBattery: true, percent: 62 });
  });
  it('knows AC power, charging or not, and a Mac with no battery', () => {
    expect(parsePmset(PMSET_AC_CHARGING)).toEqual({ detected: true, onBattery: false, percent: 41 });
    expect(parsePmset(PMSET_DESKTOP)).toEqual({ detected: true, onBattery: false, percent: null });
  });
  it('says not detected for anything it cannot read', () => {
    expect(parsePmset('')).toEqual({ detected: false, onBattery: null, percent: null });
    expect(parsePmset('pmset: command not found')).toEqual({ detected: false, onBattery: null, percent: null });
  });
});

describe('reading the default route', () => {
  it('finds the gateway', () => {
    expect(parseDefaultGateway('   route to: default\n    gateway: 172.20.10.1\n  interface: en0\n')).toBe('172.20.10.1');
    expect(parseDefaultGateway('nothing useful')).toBeUndefined();
  });
});

describe('the macOS environment', () => {
  const exec = (outputs: Record<string, string | Error>): Exec => (cmd, args) => {
    const out = outputs[`${cmd} ${args.join(' ')}`];
    if (out === undefined || out instanceof Error) return Promise.reject(out ?? new Error('not found'));
    return Promise.resolve(out);
  };

  it('reads power from pmset and calls an iPhone Personal Hotspot metered', async () => {
    const env = createMacEnvironment({ exec: exec({ 'pmset -g batt': PMSET_BATTERY, 'route -n get default': 'gateway: 172.20.10.1' }) });
    expect(await env.power()).toEqual({ detected: true, onBattery: true, percent: 62 });
    expect(await env.network()).toEqual({ detected: true, metered: true, why: 'an iPhone Personal Hotspot' });
  });

  it('calls an ordinary network unmetered, and reports not detected when a command fails', async () => {
    const ok = createMacEnvironment({ exec: exec({ 'pmset -g batt': PMSET_AC_CHARGING, 'route -n get default': 'gateway: 192.168.1.1' }) });
    expect(await ok.network()).toEqual({ detected: true, metered: false });
    const broken = createMacEnvironment({ exec: exec({}) });
    expect(await broken.power()).toEqual({ detected: false, onBattery: null, percent: null });
    expect(await broken.network()).toEqual({ detected: false, metered: null });
  });
});

describe('the resource guard', () => {
  const policy = (over: Partial<ResourcePolicy> = {}): (() => Promise<ResourcePolicy>) => () => Promise.resolve({ pauseOnBattery: true, pauseOnMetered: true, treatNetworkAsMetered: false, ...over });
  function rig(over: Partial<ResourcePolicy> = {}) {
    const env = createFakeEnvironment();
    const clock = { now: 0 };
    const guard = createResourceGuard({ environment: env, policy: policy(over), now: () => clock.now, ttlMs: 30_000 });
    return { env, clock, guard };
  }

  it('holds nothing on AC power and an ordinary network', async () => {
    const { guard } = rig();
    expect(await guard.check()).toEqual({ hold: null });
  });

  it('holds leasing on battery, and cancels running work only below 15%', async () => {
    const { env, guard, clock } = rig();
    env.setPower({ detected: true, onBattery: true, percent: 62 });
    expect(await guard.check()).toEqual({ hold: 'battery', detail: 'Paused on battery power (62%)', cancelRunning: false });
    clock.now += 31_000;
    env.setPower({ detected: true, onBattery: true, percent: 14 });
    expect(await guard.check()).toMatchObject({ hold: 'battery', cancelRunning: true, detail: expect.stringContaining('14%') });
    clock.now += 31_000;
    env.setPower({ detected: true, onBattery: true, percent: 15 });
    expect(await guard.check()).toMatchObject({ cancelRunning: false });
  });

  it('holds on a metered network, and on the manual setting even where nothing is detected', async () => {
    const a = rig();
    a.env.setNetwork({ detected: true, metered: true, why: 'an iPhone Personal Hotspot' });
    expect(await a.guard.check()).toEqual({ hold: 'metered', detail: 'Paused on a metered network (an iPhone Personal Hotspot)', cancelRunning: false });
    const b = rig({ treatNetworkAsMetered: true });
    expect(await b.guard.check()).toEqual({ hold: 'metered', detail: 'Paused: you told PR Review Dash to treat this network as metered', cancelRunning: false });
  });

  it('does nothing about a thing the user allowed, and does not guess at what it cannot detect', async () => {
    const { env, guard } = rig({ pauseOnBattery: false, pauseOnMetered: false });
    env.setPower({ detected: true, onBattery: true, percent: 5 });
    env.setNetwork({ detected: true, metered: true });
    expect(await guard.check()).toEqual({ hold: null });
    const undetected = rig();
    undetected.env.setPower({ detected: false, onBattery: null, percent: null });
    undetected.env.setNetwork({ detected: false, metered: null });
    expect(await undetected.guard.check()).toEqual({ hold: null });
  });

  it('asks the system at most once per interval, and reads the policy each time', async () => {
    const { env, guard, clock } = rig();
    await guard.check();
    await guard.check();
    expect(env.calls).toEqual({ power: 1, network: 1 });
    clock.now += 30_000;
    await guard.check();
    expect(env.calls).toEqual({ power: 2, network: 2 });
  });
});
