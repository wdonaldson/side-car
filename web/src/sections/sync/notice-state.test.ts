import { describe, expect, it } from 'vitest';
import { CHIP_NOW, FAILED, PARTIAL, status } from './chip-fixtures.js';
import { noticeFor } from './notice-state.js';

// F18 T016 (AC-F18-3.3, AC-F18-3.8): what the notice above the lists says, from the status of every source.

const at = (list: Parameters<typeof noticeFor>[0], online = true) => noticeFor(list, CHIP_NOW, online);

describe('the sync notice, from the status of each source @AC-F18-3.3 @AC-F18-3.8', () => {
  it('says nothing while all is well, stale or not yet synced: the chip says those', () => {
    expect(at([status('synced')])).toBeUndefined();
    expect(at([status('stale')])).toBeUndefined();
    expect(at([status('never')])).toBeUndefined();
    expect(at([])).toBeUndefined();
  });

  it('says a failed source by name', () => {
    expect(at([status('synced'), { ...FAILED, displayName: 'contoso' }])).toEqual({ kind: 'failed', source: 'contoso' });
  });

  it('says an expired credential, which wins over an ordinary failure', () => {
    const rejected = status('failed', { displayName: 'acme', sourceId: 'ado:acme', reason: 'credential rejected' });
    expect(at([FAILED, rejected])).toEqual({ kind: 'expired', source: 'acme' });
  });

  it('says a rate limit with when syncing resumes', () => {
    const limited = status('partial', { reason: 'rate-limited', resumeAt: CHIP_NOW + 8 * 60_000 });
    expect(at([limited])).toEqual({ kind: 'rate-limited', source: 'github.com', retryIn: 'in 8 minutes' });
    expect(at([{ ...limited, resumeAt: CHIP_NOW + 20_000 }])?.retryIn).toBe('in 1 minute');
  });

  it('says a partial sync with what is missing, when it is not a rate limit', () => {
    expect(at([status('partial', { reason: 'stopped' })])).toEqual({ kind: 'partial', missing: 'Some pull requests of github.com' });
    expect(at([PARTIAL])?.kind).toBe('rate-limited');
  });

  it('says a first sync, and never the later polls of a source that has synced before', () => {
    expect(at([status('syncing', { lastGoodSyncAt: null, staleAgeMs: null })])).toEqual({ kind: 'syncing', source: 'github.com' });
    expect(at([status('syncing')])).toBeUndefined();
  });

  it('says offline first, with how old the cached list is', () => {
    expect(at([FAILED], false)).toEqual({ kind: 'offline', cachedAgo: '4 minutes ago' });
    expect(at([], false)).toEqual({ kind: 'offline' });
  });

  it('names two sources, and counts more', () => {
    const f = (n: string) => ({ ...FAILED, sourceId: n, displayName: n });
    expect(at([f('a'), f('b')])?.source).toBe('a and b');
    expect(at([f('a'), f('b'), f('c')])?.source).toBe('3 sources');
  });
});
