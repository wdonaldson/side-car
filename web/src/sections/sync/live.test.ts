// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createSession } from '../../ui/index.js';
import { createBrowserLive } from './live.js';

// F18 T041 (#678, AC-F18-8.14): the live channel retries a dropped socket, but stops for a lost session: on the hook, and after two failed
// upgrades that GET /version shows to be a 401 (a browser does not say why an upgrade failed). A service that is merely down keeps its retry.

class FakeSocket {
  static all: FakeSocket[] = [];
  private listeners = new Map<string, ((e: unknown) => void)[]>();
  closed = false;
  constructor(readonly url: string) {
    FakeSocket.all.push(this);
  }
  addEventListener(type: string, fn: (e: unknown) => void): void {
    this.listeners.set(type, [...(this.listeners.get(type) ?? []), fn]);
  }
  emit(type: string, e: unknown = {}): void {
    for (const fn of this.listeners.get(type) ?? []) fn(e);
  }
  close(): void {
    this.closed = true;
  }
}

beforeEach(() => {
  vi.useFakeTimers();
  FakeSocket.all = [];
});
afterEach(() => vi.useRealTimers());

const rig = (status: number | 'down') => {
  const session = createSession();
  const probe = vi.fn(() => (status === 'down' ? Promise.reject(new TypeError('Failed to fetch')) : Promise.resolve(status)));
  const live = createBrowserLive({ session, socket: (url) => new FakeSocket(url) as unknown as WebSocket, versionStatus: probe, reconnectMs: 1000 });
  return { session, probe, live };
};
const fail = async (n: number) => {
  FakeSocket.all[n]?.emit('close');
  await vi.advanceTimersByTimeAsync(1000);
};

describe('the live channel', () => {
  it('opens again after a drop, and tells listeners which keys to read', async () => {
    const { live } = rig(200);
    const heard = vi.fn();
    live(heard);
    FakeSocket.all[0]?.emit('open');
    FakeSocket.all[0]?.emit('message', { data: JSON.stringify({ type: 'invalidate', keys: ['sync.status'] }) });
    expect(heard).toHaveBeenCalledWith(['sync.status']);
    await fail(0);
    expect(FakeSocket.all).toHaveLength(2);
  });

  it('stops for good when the session is lost: no more retries, the socket closed', async () => {
    const { live, session } = rig(200);
    live(() => undefined);
    session.lose();
    expect(FakeSocket.all[0]?.closed).toBe(true);
    await fail(0);
    await vi.advanceTimersByTimeAsync(10_000);
    expect(FakeSocket.all).toHaveLength(1);
  });

  it('after two upgrades that fail in a row asks /version, and a 401 loses the session and stops', async () => {
    const { live, session, probe } = rig(401);
    live(() => undefined);
    await fail(0);
    expect(probe).not.toHaveBeenCalled();
    await fail(1);
    expect(probe).toHaveBeenCalledTimes(1);
    expect(session.lost()).toBe(true);
    await vi.advanceTimersByTimeAsync(10_000);
    expect(FakeSocket.all).toHaveLength(2);
  });

  it('keeps retrying when /version does not say 401 (the service is down or only the socket failed)', async () => {
    for (const status of [200, 'down'] as const) {
      FakeSocket.all = [];
      const { live, session } = rig(status);
      const off = live(() => undefined);
      await fail(0);
      await fail(1);
      await fail(2);
      expect(session.lost()).toBe(false);
      expect(FakeSocket.all.length).toBeGreaterThanOrEqual(4);
      off();
    }
  });

  it('an upgrade that opened clears the count of failures', async () => {
    const { live, probe } = rig(401);
    live(() => undefined);
    await fail(0);
    FakeSocket.all[1]?.emit('open');
    await fail(1);
    expect(probe).not.toHaveBeenCalled();
  });
});
