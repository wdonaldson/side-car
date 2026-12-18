import type { Criterion, Principal, ScopeRef, Ulid } from '@prdash/contracts';
import { describe, expect, it } from 'vitest';
import { createCriteriaMemo } from '../app/criteria-memo.js';

// F04 T024: the criteria in force are read once per scope and person for a run of snapshot builds, and let go when one changes.

const ME: Principal = { id: 'me' as Ulid, kind: 'local' };
const YOU: Principal = { id: 'you' as Ulid, kind: 'local' };
const A: ScopeRef = { level: 'repo', key: 'gh:github.com/acme/api' };
const B: ScopeRef = { level: 'repo', key: 'gh:github.com/acme/web' };
const none: readonly Criterion[] = [];

function memo(opts: { ttlMs?: number } = {}) {
  let t = 0;
  const asked: string[] = [];
  let fail = false;
  const m = createCriteriaMemo({
    source: (scope, who) => {
      asked.push(`${who.id}@${scope.key}`);
      return fail ? Promise.reject(new Error('settings down')) : Promise.resolve(none);
    },
    now: () => t,
    ...opts,
  });
  return { m, asked, advance: (ms: number) => (t += ms), failing: (v: boolean) => (fail = v) };
}

describe('the criteria memo', () => {
  it('asks once for a scope and person however many PRs and providers ask', async () => {
    const { m, asked } = memo();
    await Promise.all(Array.from({ length: 20 }, () => m.list(A, ME)));
    await m.list(A, ME);
    expect(asked).toEqual([`me@${A.key}`]);
  });

  it('keeps a scope and a person apart', async () => {
    const { m, asked } = memo();
    await m.list(A, ME);
    await m.list(B, ME);
    await m.list(A, YOU);
    expect(asked).toEqual([`me@${A.key}`, `me@${B.key}`, `you@${A.key}`]);
  });

  it('lets go when a criterion changes, so the next read sees the edit', async () => {
    const { m, asked } = memo();
    await m.list(A, ME);
    m.clear();
    await m.list(A, ME);
    expect(asked).toHaveLength(2);
  });

  it('lets go after its time as a backstop, and not before', async () => {
    const { m, asked, advance } = memo({ ttlMs: 1000 });
    await m.list(A, ME);
    advance(999);
    await m.list(A, ME);
    expect(asked).toHaveLength(1);
    advance(1);
    await m.list(A, ME);
    expect(asked).toHaveLength(2);
  });

  it('does not keep a failed read: the next one asks again', async () => {
    const { m, asked, failing } = memo();
    failing(true);
    await expect(m.list(A, ME)).rejects.toThrow('settings down');
    failing(false);
    await expect(m.list(A, ME)).resolves.toEqual([]);
    expect(asked).toHaveLength(2);
  });

  it('a read that began before a clear does not repopulate it', async () => {
    const { m, asked } = memo();
    const first = m.list(A, ME);
    m.clear();
    await first;
    await m.list(A, ME);
    expect(asked).toHaveLength(2);
  });
});
