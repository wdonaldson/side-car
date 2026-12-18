import type { Principal, ScopeRef, Ulid } from '@prdash/contracts';
import { describe, expect, it } from 'vitest';
import { createFactProviders } from '../../../fact-providers.js';
import { FACT_CATALOGUE, createCriteriaEngine, loadBuiltinPack } from '../../criteria/index.js';
import { createMemoryFocusStateStore } from '../adapters/memory-focus-state-store.js';
import { FOCUS_BRIDGE_FACTS, createFocusFactBridge } from '../adapters/viewer-facts-bridge.js';
import { createFocusService } from '../app/service.js';
import { FOCUS_DEFAULTS } from '../app/settings.js';
import type { FocusCandidate } from '../domain/candidates.js';

// T046 (D27): the Focus fact bridge is scaffolding that fills five viewer facts from the queue's records so the built-in `view.focus.*`
// criteria can decide Focus's reasons. It claims no fact another provider owns, says unknown for a PR the queue did not give Focus, and
// leaves a reason unmet where a fact it needs has no provider yet (`approvals.viewerApprovalStale`). Fictional data.

const WHO: Principal = { id: 'owner-1' as Ulid, kind: 'local' };
const NOW = 1_000_000_000;
const pr = (n: number, over: Partial<FocusCandidate> = {}, facts: Partial<FocusCandidate['facts']> = {}): FocusCandidate => ({
  prKey: `gh:contoso/payments#${n}`, source: 'github', org: 'contoso', repo: 'contoso/payments', number: n, title: `Change ${n}`, url: `https://github.example/contoso/payments/pull/${n}`,
  author: { kind: 'human', name: 'Riley Quinn' }, waitHours: 5, p75Hours: 24, p75From: 'team', size: { added: 10, deleted: 2, files: 1, budget: 400 }, risk: 'low', riskFrom: 'docs/**',
  ai: { state: 'not-run' }, checks: 'pass', approvals: { have: 0, need: 1 }, openThreads: 0, conflict: false, newCommits: 0, repliesWaiting: 0, score: 100 - n, factors: [],
  facts: { requestedMe: false, requestedTeam: false, lastPushAt: 0, mentionsMe: false, authoredByMe: false, ...facts }, ...over,
});

/** The PR entries of Focus (Critical and Other; a system alert has no PR). */
const listed = (f: { critical: readonly unknown[]; other: readonly unknown[] }): { prKey: string; reasons: { reason: string }[] }[] =>
  [...f.critical, ...f.other].filter((e): e is { prKey: string; reasons: { reason: string }[] } => typeof (e as { prKey?: unknown }).prKey === 'string');

function rig(records: FocusCandidate[]) {
  const bridge = createFocusFactBridge();
  const engine = createCriteriaEngine({ providers: [bridge.provider] });
  const criteria = loadBuiltinPack().criteria.filter((c) => c.id.startsWith('view.focus.'));
  const service = createFocusService({
    candidates: bridge.tracking({ list: () => Promise.resolve(records) }),
    showDrafts: () => Promise.resolve(false),
    criteria: { list: () => Promise.resolve(criteria.map((criterion) => ({ criterion }))) },
    engine,
    scopeOf: (k): ScopeRef => ({ level: 'repo', key: k.replace(/#\d+$/, '') }),
    state: createMemoryFocusStateStore(),
    settings: () => Promise.resolve(FOCUS_DEFAULTS),
    now: () => NOW,
  });
  return { bridge, service };
}

describe('the Focus fact bridge @AC-F03-1.1', () => {
  it('claims five viewer facts, all catalogued, and none that facts.readiness or any other provider fills', () => {
    const { bridge } = rig([]);
    expect(bridge.provider.facts.map((f) => f.id).sort()).toEqual([...FOCUS_BRIDGE_FACTS].sort());
    expect(FOCUS_BRIDGE_FACTS.filter((id) => !FACT_CATALOGUE.some((f) => f.id === id))).toEqual([]);
    const others = createFactProviders({ prs: { get: () => Promise.resolve(undefined) }, blobReader: () => Promise.resolve(undefined), belowReserve: () => false, criteria: () => Promise.resolve([]) }).flatMap((p) => p.facts.map((f) => f.id));
    // `facts.readiness` (F05 T007) fills these; the bridge must never claim them, whether or not that provider is in this build yet.
    const readiness = ['readiness.ready', 'readiness.conflict', 'readiness.mergeable', 'checks.required', 'checks.failingNames', 'approvals.count', 'approvals.required', 'approvals.remaining', 'approvals.changesRequested', 'workItem.linked'];
    for (const id of FOCUS_BRIDGE_FACTS) {
      expect(others, id).not.toContain(id);
      expect(readiness, id).not.toContain(id);
    }
    expect(FOCUS_BRIDGE_FACTS).not.toContain('approvals.viewerApprovalStale');
  });

  it('puts my PR with replies waiting under "yours", and a PR that mentions me under "mentioned"', async () => {
    const { service } = rig([pr(1, { repliesWaiting: 2 }, { authoredByMe: true }), pr(2, {}, { mentionsMe: true }), pr(3)]);
    const focus = await service.read(WHO, {} as never);
    const byKey = new Map(listed(focus).map((e) => [e.prKey, e.reasons.map((r) => r.reason)] as const));
    expect(byKey.get('gh:contoso/payments#1')).toContain('yours');
    expect(byKey.get('gh:contoso/payments#2')).toContain('mentioned');
    expect(byKey.has('gh:contoso/payments#3')).toBe(false);
  });

  it('does not count a review request as "requested" while the approval being stale is unknown, and says what it could not know', async () => {
    const { service } = rig([pr(4, {}, { requestedMe: true, lastPushAt: 1 })]);
    const focus = await service.read(WHO, {} as never);
    expect(listed(focus).map((e) => e.prKey)).not.toContain('gh:contoso/payments#4');
    expect(focus.leftOut.find((l) => l.reason === 'requested')?.because ?? '').toMatch(/not known yet/);
  });

  it('knows nothing of a PR the queue did not list', async () => {
    const { bridge } = rig([]);
    const into = new Map<string, unknown>();
    await bridge.provider.provide('gh:contoso/payments#9' as never, WHO, into as never);
    expect(into.size).toBe(0);
  });
});
