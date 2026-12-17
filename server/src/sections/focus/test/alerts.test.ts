import type { ExpiringCredential } from '../../credentials/app/warnings.js';
import { describe, expect, it } from 'vitest';
import { CREDENTIALS_LINK, credentialAlerts } from '../app/alerts.js';
import { FOCUS_EVENT_KINDS, focusKeysFor } from '../app/consumer.js';

// F12 T034 (AC-F12-4.2 partial, AC-F03-1.8): an expiring credential is a Critical system item when open PRs depend on it, and not otherwise.

const DAY = 86_400_000;
const NOW = Date.UTC(2026, 11, 16);
const credential = (over: Partial<ExpiringCredential>): ExpiringCredential => ({ credentialId: 'c1', name: 'Work token', scopeRef: 'gh:github.com/contoso', expiresAt: NOW + 10 * DAY, state: 'expiring', daysLeft: 10, openPrs: 3, critical: true, ...over });
const fake = (list: ExpiringCredential[], seen: number[] = []) => ({ expiringCredentials: (at?: number) => { seen.push(at ?? -1); return Promise.resolve(list); } });

describe('credential alerts', () => {
  it('makes one Critical item for a credential ending in 10 days that open PRs depend on, linking to Settings, Credentials', async () => {
    const seen: number[] = [];
    const out = await credentialAlerts(fake([credential({})], seen))(NOW);
    expect(out).toEqual([{ id: 'credential:c1', label: 'The Work token credential expires in 10 days', level: 'soon', link: CREDENTIALS_LINK }]);
    expect(seen).toEqual([NOW]);
  });

  it('makes none for a credential with no open PR, which Settings still warns about', async () => {
    expect(await credentialAlerts(fake([credential({ openPrs: 0, critical: false })]))(NOW)).toEqual([]);
  });

  it('is more urgent the nearer the end, and Now once it has ended', async () => {
    const out = await credentialAlerts(fake([
      credential({ credentialId: 'a', daysLeft: 1 }), credential({ credentialId: 'b', daysLeft: 6 }), credential({ credentialId: 'c', state: 'expired' }),
    ]))(NOW);
    expect(out.map((a) => [a.id, a.level])).toEqual([['credential:a', 'now'], ['credential:b', 'today'], ['credential:c', 'now']]);
    expect(out[0]?.label).toBe('The Work token credential expires in 1 day');
    expect(out[2]?.label).toBe('The Work token credential has expired');
  });

  it('carries the name the user gave and the time, and nothing else about the credential', async () => {
    const [item] = await credentialAlerts(fake([credential({ scopeRef: 'gh:github.com/contoso' })]))(NOW);
    expect(JSON.stringify(item)).not.toContain('contoso');
    expect(Object.keys(item ?? {}).sort()).toEqual(['id', 'label', 'level', 'link']);
  });
});

describe('the live keys', () => {
  it('names Focus for each event it reads and for no other', () => {
    expect(focusKeysFor({ kind: 'review.requested' })).toEqual(['focus']);
    expect(focusKeysFor({ kind: 'credential.status.changed' })).toEqual(['focus']);
    expect(focusKeysFor({ kind: 'worker.paused' })).toEqual([]);
    expect(FOCUS_EVENT_KINDS.has('mention.received')).toBe(true);
  });
});
