import { chmodSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createLoggerFactory } from '@prdash/core';
import { LIVE_KEY_CREDENTIALS, LIVE_PATH, LOOPBACK_HOST, tokenCookieName, TOKEN_PARAM, createApiClient, type LiveMessage } from '@prdash/shared';
import { afterEach, describe, expect, it } from 'vitest';
import { credentialLiveKeys } from '../src/sections/credentials/index.js';
import { createRegistrations } from '../src/registrations.js';
import { startService, type ServiceHandle } from '../src/sections/service/process.js';
import { MIGRATIONS, openStorage } from '../src/sections/storage/index.js';
import { serviceCompose } from '../src/service-handlers.js';

// F12 FR-011 (T037): `credential.status.changed` reaches an open browser as an `invalidate` of the credentials key, from the real
// service, so Settings → Credentials reads again when a result or a warning is recorded. The key says what to read, never the data.

const LAUNCH = 'launch-token-0123456789';
const NOW = Date.parse('2026-03-07T15:00:00Z');
const dirs: string[] = [];
const handles: ServiceHandle[] = [];
afterEach(async () => {
  while (handles.length > 0) await handles.pop()?.stop();
  while (dirs.length > 0) rmSync(dirs.pop() as string, { recursive: true, force: true });
});

async function rig() {
  const dir = mkdtempSync(join(tmpdir(), 'prdash-cred-live-'));
  dirs.push(dir);
  (await openStorage({ dataDir: dir, migrations: MIGRATIONS, appVersion: '0.0.1', now: () => NOW })).db.close();
  const { settingKeys } = await createRegistrations({});
  const logs = createLoggerFactory({ destination: { write: () => undefined }, level: 'debug' });
  const handle = await startService({ dataDir: dir, token: LAUNCH, port: 0, webRoot: '/nonexistent-web-root', now: () => NOW, appVersion: '0.0.1', logs, compose: serviceCompose({ settingKeys, env: { PATH: join(dir, 'no-tools'), HOME: dir }, home: dir, now: () => NOW }) });
  handles.push(handle);
  const base = new URL(handle.url).origin;
  const api = createApiClient({ fetch: ((path: string, init?: RequestInit) => fetch(`${base}${path}`, { ...init, headers: { ...(init?.headers as Record<string, string> | undefined), cookie: `${tokenCookieName(Number(new URL(base).port))}=${LAUNCH}` } })) as typeof fetch });
  return { dir, base, api };
}

describe('credential.status.changed on the live channel (FR-011)', () => {
  it('maps only that event to the credentials key', () => {
    expect(credentialLiveKeys({ kind: 'credential.status.changed' })).toEqual([LIVE_KEY_CREDENTIALS]);
    expect(credentialLiveKeys({ kind: 'sync.cycle.completed' })).toEqual([]);
  });

  it('tells an open browser to read the credentials again when a warning appears, and holds no path or token', async () => {
    const r = await rig();
    const file = join(r.dir, 'github-token');
    writeFileSync(file, 'mock-token-priya\n', { mode: 0o600 });
    chmodSync(file, 0o600);
    const socket = new WebSocket(`ws://${LOOPBACK_HOST}:${new URL(r.base).port}${LIVE_PATH}?${TOKEN_PARAM}=${LAUNCH}`);
    const messages: LiveMessage[] = [];
    socket.addEventListener('message', (e) => messages.push(JSON.parse(String(e.data)) as LiveMessage));
    await expect.poll(() => messages.some((m) => m.type === 'hello')).toBe(true);
    await r.api.createCredential({ name: 'Contoso token file', scopeRef: 'gh:github.contoso.test', purpose: 'api', kind: 'file', locator: file });
    const asked = (): number => messages.filter((m) => m.type === 'invalidate' && m.keys.includes(LIVE_KEY_CREDENTIALS)).length;
    await new Promise((resolve) => setTimeout(resolve, 400));
    expect(asked()).toBe(0); // nothing changed yet
    chmodSync(file, 0o644);
    await r.api.credentials(); // the overview is read: the warning is found and recorded
    await expect.poll(asked, { timeout: 3000 }).toBe(1);
    expect(JSON.stringify(messages)).not.toContain(r.dir);
    expect(JSON.stringify(messages)).not.toContain('mock-token-priya');
    socket.close();
  });
});
