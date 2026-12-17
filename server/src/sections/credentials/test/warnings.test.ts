import { TOKEN_PATTERNS } from '@prdash/core';
import { describe, expect, it } from 'vitest';
import { createMemoryEventLog } from '../../storage/index.js';
import { createMemoryCredentialStore } from '../adapters/memory-credential-store.js';
import { createFakeKeychain } from '../adapters/keychain.js';
import { createRunTool } from '../adapters/run-tool.js';
import { createCredentialsService, type CredentialsService } from '../app/service.js';
import type { ActivityEvent } from '../app/warnings.js';
import { DAY_MS } from '../domain/expiry.js';

// F12 T019 to T021 (AC-F12-4.1, AC-F12-4.2): the warnings the service works out and the events they leave. A fixed clock, a fake
// file mode, an event log in memory and an Activity that keeps what it was given.

const T0 = Date.UTC(2026, 11, 17, 12);
const SRC = 'gh:github.contoso.test';
const FILE = '/home/dev/.config/prdash/github-token';

interface Rig {
  service: CredentialsService;
  modes: Map<string, number | undefined>;
  setNow(at: number): void;
  events(): Promise<{ kind: string; eventKey: string; payload: Record<string, unknown> }[]>;
  activity: { credentialId: string; name: string; event: ActivityEvent; at: number }[];
  prs: Map<string, number>;
}

function rig(options: { platform?: NodeJS.Platform } = {}): Rig {
  let now = T0;
  let n = 0;
  let e = 0;
  const log = createMemoryEventLog({ now: () => now, ulid: () => `E${String(++e).padStart(10, '0')}` as never });
  const modes = new Map<string, number | undefined>([[FILE, 0o600]]);
  const activity: Rig['activity'] = [];
  const prs = new Map<string, number>();
  const days = new Set<string>();
  const service = createCredentialsService({
    store: createMemoryCredentialStore(), ownerId: 'OWNER', home: '/home/dev', now: () => now, ulid: () => `01TESTTESTTESTTESTTESTTE${String(++n).padStart(2, '0')}`,
    keychain: createFakeKeychain([]), run: createRunTool({ env: {} }), askpassPath: () => Promise.resolve('/data/askpass.sh'),
    platform: options.platform ?? 'linux', fileMode: (path) => Promise.resolve(modes.get(path)), events: log,
    openPrs: (scope) => Promise.resolve(prs.get(scope) ?? 0),
    activity: {
      recordOncePerDay: (entry, at) => {
        const key = `${entry.credentialId}:${entry.event}:${new Date(at).toISOString().slice(0, 10)}`;
        if (days.has(key)) return Promise.resolve(false);
        days.add(key);
        activity.push({ ...entry, at });
        return Promise.resolve(true);
      },
    },
  });
  return {
    service, modes, activity, prs, setNow: (at) => void (now = at),
    events: async () => (await log.readAfter(0, 100)).map((x) => ({ kind: x.kind, eventKey: x.eventKey, payload: x.payload })),
  };
}

const token = (over: { expiresAt?: number } = {}) => ({ name: 'Contoso token file', scopeRef: SRC, purpose: 'api' as const, kind: 'file' as const, locator: FILE, ...over });

describe('permission warnings (T019) @AC-F12-4.1', () => {
  it('shows nothing for a file only the owner can read', async () => {
    const r = rig();
    const { credential } = await r.service.create(token());
    expect((await r.service.list())[0]?.status).toBeUndefined();
    expect(await r.service.status(credential.id)).toBeUndefined();
    expect(await r.events()).toEqual([]);
  });

  it.each([[0o640, 'group-readable', '0640'], [0o644, 'world-readable', '0644'], [0o777, 'world-readable', '0777']])('mode %o is %s, said with the mode, when the overview is read', async (mode, warning, text) => {
    const r = rig();
    await r.service.create(token());
    r.modes.set(FILE, mode);
    expect((await r.service.list())[0]?.status).toMatchObject({ permsWarning: warning, permsMode: text });
  });

  it('is looked at when the file is loaded for use and when it is Tested, and clears when the file is fixed', async () => {
    const r = rig();
    const { credential } = await r.service.create(token());
    r.modes.set(FILE, 0o644);
    await (await r.service.tokenSource(credential.id)).getToken().catch(() => undefined); // the file is not there to read; the stat is what matters
    expect(await r.service.status(credential.id)).toMatchObject({ permsWarning: 'world-readable', permsMode: '0644' });
    r.modes.set(FILE, 0o600);
    await r.service.recordStatus(credential.id, { lastTestAt: T0, lastResult: 'ok' }); // what Test does
    expect(await r.service.status(credential.id)).toMatchObject({ permsWarning: null, permsMode: null, lastResult: 'ok' });
  });

  it('says nothing on a platform without modes', async () => {
    const r = rig({ platform: 'win32' });
    await r.service.create(token());
    r.modes.set(FILE, 0o777);
    expect((await r.service.list())[0]?.status).toBeUndefined();
  });

  it('appends one credential.status.changed event for each change, and none for a look that finds the same', async () => {
    const r = rig();
    const { credential } = await r.service.create(token());
    r.modes.set(FILE, 0o644);
    await r.service.list();
    await r.service.list();
    r.modes.set(FILE, 0o600);
    await r.service.list();
    const events = await r.events();
    expect(events.map((x) => x.kind)).toEqual(['credential.status.changed', 'credential.status.changed']);
    expect(events.map((x) => x.payload)).toEqual([
      { credentialId: credential.id, change: 'permissions', warning: 'world-readable' },
      { credentialId: credential.id, change: 'permissions', warning: 'none' },
    ]);
  });
});

describe('expiry (T020) @AC-F12-4.2', () => {
  it('lists the credentials that end within 14 days or already have, soonest first, with what depends on each', async () => {
    const r = rig();
    const soon = await r.service.create(token({ expiresAt: T0 + 3 * DAY_MS }));
    await r.service.create({ name: 'Acme token', scopeRef: 'gh:ghe.acme.test', purpose: 'api', kind: 'file', locator: '/home/dev/acme', expiresAt: T0 - DAY_MS });
    await r.service.create({ name: 'Far token', scopeRef: 'ado:dev.azure.com/contoso', purpose: 'api', kind: 'file', locator: '/home/dev/far', expiresAt: T0 + 60 * DAY_MS });
    await r.service.create({ name: 'No date', scopeRef: 'gh:other.test', purpose: 'api', kind: 'file', locator: '/home/dev/none' });
    r.prs.set(SRC, 4);
    const list = await r.service.expiringCredentials(T0);
    expect(list.map((x) => [x.name, x.state, x.daysLeft, x.openPrs, x.critical])).toEqual([
      ['Acme token', 'expired', undefined, 0, false],
      ['Contoso token file', 'expiring', 3, 4, true],
    ]);
    expect(list[1]).toMatchObject({ credentialId: soon.credential.id, scopeRef: SRC, expiresAt: T0 + 3 * DAY_MS });
  });

  it('prefers the platform\'s date, as recorded by a Test, over the one the user typed', async () => {
    const r = rig();
    const { credential } = await r.service.create(token({ expiresAt: T0 + 3 * DAY_MS }));
    await r.service.recordStatus(credential.id, { expiresAt: T0 + 90 * DAY_MS, lastTestAt: T0, lastResult: 'ok' });
    expect(await r.service.expiringCredentials(T0)).toEqual([]);
  });

  it('is evaluated at the clock it is given', async () => {
    const r = rig();
    await r.service.create(token({ expiresAt: T0 + 20 * DAY_MS }));
    expect(await r.service.expiringCredentials(T0)).toEqual([]);
    expect((await r.service.expiringCredentials(T0 + 7 * DAY_MS)).map((x) => x.daysLeft)).toEqual([13]);
  });
});

describe('events and Activity (T021) @AC-F12-4.2', () => {
  it('records one Activity entry per credential per day for expiring, and an event once for the date and state', async () => {
    const r = rig();
    const { credential } = await r.service.create(token({ expiresAt: T0 + 5 * DAY_MS }));
    await r.service.list();
    await r.service.list();
    expect(r.activity).toEqual([{ credentialId: credential.id, name: 'Contoso token file', event: 'expiring', at: T0 }]);
    r.setNow(T0 + DAY_MS);
    await r.service.list();
    expect(r.activity.map((x) => x.event)).toEqual(['expiring', 'expiring']);
    const expiry = (await r.events()).filter((x) => x.payload['change'] === 'expiry');
    expect(expiry).toHaveLength(1);
    expect(expiry[0]?.payload).toMatchObject({ credentialId: credential.id, state: 'expiring', expiresAt: T0 + 5 * DAY_MS });
    r.setNow(T0 + 6 * DAY_MS);
    await r.service.list();
    expect((await r.events()).filter((x) => x.payload['change'] === 'expiry').map((x) => x.payload['state'])).toEqual(['expiring', 'expired']);
  });

  it.each([['rejected', 'failed'], ['sso-required', 'failed'], ['no-access', 'failed'], ['unreachable', 'failed'], ['git-failed', 'failed'], ['unavailable', 'unavailable']] as const)(
    'a Test that says %s is a %s entry once a day, and an event',
    async (result, event) => {
      const r = rig();
      const { credential } = await r.service.create(token());
      await r.service.recordStatus(credential.id, { lastTestAt: T0, lastResult: result, lastResultDetail: 'It did not work.' });
      await r.service.recordStatus(credential.id, { lastTestAt: T0 + 1, lastResult: result, lastResultDetail: 'It did not work.' });
      expect(r.activity.map((x) => x.event)).toEqual([event]);
      expect((await r.events()).filter((x) => x.payload['change'] === 'result').map((x) => x.payload['result'])).toEqual([result]);
    },
  );

  it('a credential that is both expiring and refused gets both entries, each once a day', async () => {
    const r = rig();
    const { credential } = await r.service.create(token({ expiresAt: T0 + 2 * DAY_MS }));
    await r.service.recordStatus(credential.id, { lastTestAt: T0, lastResult: 'rejected', lastResultDetail: 'The platform rejected this credential.' });
    await r.service.list();
    expect(r.activity.map((x) => x.event).sort()).toEqual(['expiring', 'failed']);
  });

  it('says nothing for a Test that works', async () => {
    const r = rig();
    const { credential } = await r.service.create(token());
    await r.service.recordStatus(credential.id, { lastTestAt: T0, lastResult: 'ok' });
    expect(r.activity).toEqual([]);
    expect((await r.events()).filter((x) => x.payload['change'] === 'result')).toHaveLength(1);
  });

  it('a file that cannot be read becomes the unavailable state once, and clears when it can be read again', async () => {
    const r = rig();
    const { credential } = await r.service.create(token());
    const source = await r.service.tokenSource(credential.id);
    await expect(source.getToken()).rejects.toMatchObject({ name: 'CredentialUnavailable' });
    await expect(source.getToken()).rejects.toMatchObject({ name: 'CredentialUnavailable' });
    expect(await r.service.status(credential.id)).toMatchObject({ lastResult: 'unavailable' });
    expect(r.activity.map((x) => x.event)).toEqual(['unavailable']);
    expect((await r.events()).filter((x) => x.payload['change'] === 'result')).toHaveLength(1);
  });

  it('carries the name and id and never the locator or any value: the entries and events pass the scan', async () => {
    const r = rig();
    const { credential } = await r.service.create(token({ expiresAt: T0 + DAY_MS }));
    await r.service.recordStatus(credential.id, { lastTestAt: T0, lastResult: 'rejected', lastResultDetail: 'The platform rejected this credential.' });
    const everything = JSON.stringify([r.activity, await r.events()]);
    expect(everything).toContain(credential.id);
    expect(everything).toContain('Contoso token file');
    expect(everything).not.toContain(FILE);
    expect(everything).not.toContain('/home/dev');
    for (const { pattern } of TOKEN_PATTERNS) expect(new RegExp(pattern.source, pattern.flags.replace('g', '')).test(everything)).toBe(false);
  });
});
