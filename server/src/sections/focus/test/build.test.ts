import { FOCUS_REASON_IDS, FocusResponse, type FocusReasonEntry, type FocusReasonId, type FocusUrgency } from '@prdash/shared';
import { Value } from '@sinclair/typebox/value';
import { describe, expect, it } from 'vitest';
import { buildFocus, type FocusLocalState, type FocusMatch, type SystemAlertItem } from '../domain/build.js';
import { selectCandidates, type FocusCandidate } from '../domain/candidates.js';

// T007, AC-F03-1.1, 1.2, 1.4 and 1.9, and FR-021 and FR-022: the read model over fixed inputs and a fixed clock. Fictional data.

const NOW = 1_000_000;
const HOUR = 3_600_000;

function pr(n: number, over: Partial<FocusCandidate> = {}): FocusCandidate {
  return {
    prKey: `github:contoso/payments#${n}`, source: 'github', org: 'contoso', repo: 'contoso/payments', number: n, title: `Change ${n}`, url: `https://github.example/contoso/payments/pull/${n}`,
    author: { kind: 'human', name: 'Riley Quinn' }, waitHours: 5, p75Hours: 24, p75From: 'team', size: { added: 10, deleted: 2, files: 1, budget: 400 }, risk: 'low', riskFrom: 'docs/**',
    ai: { state: 'not-run' }, checks: 'pass', approvals: { have: 0, need: 1 }, openThreads: 0, conflict: false, newCommits: 0, repliesWaiting: 0, score: 10, factors: [{ label: 'Waiting', points: 10 }],
    facts: { requestedMe: true, requestedTeam: false, lastPushAt: 0, mentionsMe: false, authoredByMe: false }, ...over,
  };
}
const mine = (n: number, over: Partial<FocusCandidate> = {}): FocusCandidate => pr(n, { facts: { requestedMe: false, requestedTeam: false, lastPushAt: 0, mentionsMe: false, authoredByMe: true }, ...over });

const block = (reason: FocusReasonId): FocusReasonEntry =>
  reason === 'requested' ? { reason, criterionId: 'view.focus.requested', tag: 'Requested', actions: [{ kind: 'review', label: 'Review' }], detail: { by: 'Sam Lee', at: NOW - HOUR } }
  : reason === 'raised' ? { reason, criterionId: 'view.focus.raised', tag: 'Raised', actions: [], detail: { severity: 'high', file: 'a.ts', text: 't', model: 'mock-engine', ageHours: 1, more: 0 } }
  : reason === 'owner' ? { reason, criterionId: 'view.focus.owner', tag: 'Owner', actions: [], detail: { rule: 'CODEOWNERS 4', pattern: 'ledger/**', via: 'codeowners', ownedFiles: 2 } }
  : reason === 'mentioned' ? { reason, criterionId: 'view.focus.mentioned', tag: 'Mentioned', actions: [], detail: { excerpt: 'hi', author: 'Sam Lee', ageHours: 1, location: 'a.ts:1', threadId: 'T1' } }
  : { reason, criterionId: 'view.focus.yours-ready', tag: 'Ready', actions: [], detail: { needs: [], waiting: [], canMerge: false, autoMergeOn: false, platformWord: 'Merge' } };
const urgent = (level: FocusUrgency['level'] = 'now'): FocusUrgency => ({ criterionId: `urg.${level}`, label: `Urgent ${level}`, level });
const match = (r: FocusCandidate, reasons: FocusReasonId[], urgency: FocusUrgency[] = [], unknown: FocusMatch['unknown'] = []): FocusMatch => ({ prKey: r.prKey, reasons: reasons.map(block), urgency, unknown });

const state = (over: Partial<FocusLocalState> = {}): FocusLocalState => ({
  snoozed: new Set(), hides: new Map(), awayHeld: new Set(), slots: { used: 0, cap: 5 }, followUps: [], warnAt: 5, ...over,
});
const run = (records: FocusCandidate[], matches: FocusMatch[], over: Partial<FocusLocalState> = {}, alerts: SystemAlertItem[] = [], showDrafts = false) =>
  buildFocus(selectCandidates(records, showDrafts), matches, alerts, state(over), NOW);
const keys = (cards: { prKey?: string }[]): (string | undefined)[] => cards.map((c) => c.prKey);

describe('Other: who is in it and in what order', () => {
  it('lists others’ PRs by score, then the user’s own by score, and no PR without a reason (AC-F03-1.1)', () => {
    const a = pr(1, { score: 5 }), b = pr(2, { score: 30 }), c = mine(3, { score: 99 }), d = pr(4, { score: 50 }), none = pr(5, { score: 100 });
    const out = run([a, b, c, d, none], [match(a, ['requested']), match(b, ['mentioned']), match(c, ['yours']), match(d, ['owner']), match(none, [])]);
    expect(keys(out.other)).toEqual([d.prKey, b.prKey, a.prKey, c.prKey]);
  });

  it('breaks a tie by the longer wait, then the lower number, as the queue does', () => {
    const a = pr(7, { score: 10, waitHours: 5 }), b = pr(3, { score: 10, waitHours: 5 }), c = pr(9, { score: 10, waitHours: 8 });
    const out = run([a, b, c], [match(a, ['requested']), match(b, ['requested']), match(c, ['requested'])]);
    expect(keys(out.other)).toEqual([c.prKey, b.prKey, a.prKey]);
  });

  it('shows every reason on a card, in the order of the five tiles', () => {
    const a = pr(1);
    const out = run([a], [match(a, ['mentioned', 'requested', 'owner'])]);
    expect(out.other[0]?.reasons.map((r) => r.reason)).toEqual(['requested', 'owner', 'mentioned']);
  });
});

describe('Critical: the order, the disjoint rule and the counts (AC-F03-1.2, 1.4, 1.9)', () => {
  it('sorts Now, Today, Soon, then score, and puts a system problem after the PRs of its level, by label', () => {
    const soon = pr(1, { score: 90 }), todayLow = pr(2, { score: 10 }), todayHigh = pr(3, { score: 70 }), now = pr(4, { score: 1 });
    const alerts: SystemAlertItem[] = [{ id: 'b', label: 'B token expires', level: 'today', link: '#b' }, { id: 'a', label: 'A token expires', level: 'today', link: '#a' }];
    const out = run([soon, todayLow, todayHigh, now], [match(soon, [], [urgent('soon')]), match(todayLow, [], [urgent('today')]), match(todayHigh, [], [urgent('today')]), match(now, [], [urgent('now')])], {}, alerts);
    expect(out.critical.map((c) => (c.kind === 'pr' ? c.prKey : c.alertId))).toEqual([now.prKey, todayHigh.prKey, todayLow.prKey, 'a', 'b', soon.prKey]);
  });

  it('uses the strongest level a PR meets', () => {
    const a = pr(1, { score: 1 }), b = pr(2, { score: 99 });
    const out = run([a, b], [match(a, [], [urgent('soon'), urgent('now')]), match(b, [], [urgent('today')])]);
    expect(keys(out.critical as { prKey?: string }[])).toEqual([a.prKey, b.prKey]);
  });

  it('does not repeat a Critical PR in Other, so the tiles count Other only, and the count is Critical plus Other', () => {
    const a = pr(1, { score: 50 }), b = pr(2), c = pr(3);
    const out = run([a, b, c], [match(a, ['requested', 'mentioned'], [urgent()]), match(b, ['requested']), match(c, ['mentioned'])]);
    expect(out.critical).toHaveLength(1);
    expect(keys(out.other)).toEqual([b.prKey, c.prKey]);
    expect(out.tiles).toEqual([{ reason: 'requested', count: 1 }, { reason: 'raised', count: 0 }, { reason: 'owner', count: 0 }, { reason: 'mentioned', count: 1 }, { reason: 'yours', count: 0 }]);
    expect(out.count).toBe(3);
  });

  it('counts a system problem in Critical and warns only above the threshold', () => {
    const five = Array.from({ length: 5 }, (_, i) => pr(i + 1));
    const m = five.map((r) => match(r, [], [urgent()]));
    expect(run(five, m).warn).toBe(false);
    const alert: SystemAlertItem = { id: 'x', label: 'Token expires', level: 'now', link: '#x' };
    const withAlert = run(five, m, {}, [alert]);
    expect(withAlert.warn).toBe(true);
    expect(withAlert.count).toBe(6);
  });

  it('lists a PR with an urgency criterion and no reason in Critical, and nowhere else', () => {
    const a = pr(1);
    const out = run([a], [match(a, [], [urgent()])]);
    expect(out.critical).toHaveLength(1);
    expect(out.other).toEqual([]);
  });
});

describe('snooze, hide and away (AC-F03-1.6, spec question 4)', () => {
  it('takes a snoozed PR out of Other and the counts, and not out of Critical', () => {
    const a = pr(1), b = pr(2);
    const out = run([a, b], [match(a, ['requested']), match(b, ['requested'], [urgent()])], { snoozed: new Set([a.prKey, b.prKey]) });
    expect(out.other).toEqual([]);
    expect(out.critical).toHaveLength(1);
    expect(out.count).toBe(1);
    expect(out.tiles.every((t) => t.count === 0)).toBe(true);
  });

  it('hides a Critical row for its hour and keeps the PR in Other, with its clock, when it has a reason', () => {
    const a = pr(1);
    const until = NOW + HOUR / 2;
    const out = run([a], [match(a, ['requested'], [urgent()])], { hides: new Map([[`pr:${a.prKey}`, until]]) });
    expect(out.critical).toEqual([]);
    expect(out.other).toHaveLength(1);
    expect(out.other[0]?.hiddenUntil).toBe(until);
    expect(out.count).toBe(1);
  });

  it('drops a hidden urgency-only PR altogether, and brings it back when the hour has passed with no wake event', () => {
    const a = pr(1);
    const hidden = run([a], [match(a, [], [urgent()])], { hides: new Map([[`pr:${a.prKey}`, NOW + 1]]) });
    expect(hidden.critical).toEqual([]);
    expect(hidden.count).toBe(0);
    const back = run([a], [match(a, [], [urgent()])], { hides: new Map([[`pr:${a.prKey}`, NOW]]) });
    expect(back.critical).toHaveLength(1);
  });

  it('hides a system problem by its alert id', () => {
    const alert: SystemAlertItem = { id: 'cred', label: 'Token expires', level: 'now', link: '#c' };
    expect(run([], [], { hides: new Map([['alert:cred', NOW + 1]]) }, [alert]).critical).toEqual([]);
    expect(run([], [], {}, [alert]).critical).toHaveLength(1);
  });

  it('takes a request held while away out of everything and out of the counts, and lists it under Away', () => {
    const a = pr(1), b = pr(2), held = pr(3);
    const out = run([a, b, held], [match(a, ['requested']), match(b, [], [urgent()]), match(held, ['requested'], [urgent()])], {
      awayHeld: new Set([held.prKey]), away: { until: NOW + 5 * HOUR, backup: { id: 'p-quinn', name: 'Quinn Park' } },
    });
    expect(out.count).toBe(2);
    expect(out.critical).toHaveLength(1);
    expect(keys(out.other)).toEqual([a.prKey]);
    expect(keys(out.away?.held ?? [])).toEqual([held.prKey]);
    expect(out.tiles.find((t) => t.reason === 'requested')?.count).toBe(1);
  });

  it('carries the slots, the follow-ups and the clock through', () => {
    const out = run([], [], { slots: { used: 3, cap: 5 }, followUps: [{ id: 'F1', note: 'Ask about retries', origin: 'remind-me', createdAt: 1 }] });
    expect(out).toMatchObject({ slots: { used: 3, cap: 5 }, followUps: [{ id: 'F1' }], asOf: NOW, count: 0, warn: false });
  });
});

describe('the reason filter', () => {
  it('shows only PRs with that reason and changes no count or tile', () => {
    const a = pr(1), b = pr(2);
    const matches = [match(a, ['requested']), match(b, ['mentioned'])];
    const all = run([a, b], matches);
    const filtered = buildFocus(selectCandidates([a, b], false), matches, [], state(), NOW, 'mentioned');
    expect(keys(filtered.other)).toEqual([b.prKey]);
    expect(filtered.ff).toBe('mentioned');
    expect(filtered.count).toBe(all.count);
    expect(filtered.tiles).toEqual(all.tiles);
  });
});

describe('a fact the queue does not know (FR-021)', () => {
  const unknownFacts = { risk: 'unknown', conflict: 'unknown', newCommits: 'unknown', repliesWaiting: 'unknown', approvals: { have: 0, need: 'unknown' } } as const;

  it('keeps each unknown as "unknown" on the card, never zero, false or a good state', () => {
    const a = mine(1, unknownFacts);
    const card = run([a], [match(a, ['yours'])]).other[0];
    expect(card).toMatchObject({ risk: 'unknown', conflict: 'unknown', newCommits: 'unknown', repliesWaiting: 'unknown', approvalsNeeded: 'unknown' });
    expect(card?.ai).toEqual({ state: 'not-run' });
  });

  it('counts the PRs a reason left out for an unknown fact, once each, with the cause', () => {
    const a = mine(1, unknownFacts), b = mine(2, unknownFacts), c = pr(3);
    const out = run([a, b, c], [
      match(a, [], [], [{ reason: 'yours', because: 'mergeability is not cached yet' }, { reason: 'yours', because: 'mergeability is not cached yet' }]),
      match(b, [], [], [{ reason: 'yours', because: 'mergeability is not cached yet' }]),
      match(c, ['requested'], [], [{ reason: 'owner', because: 'ownership rules are not cached for this repo' }]),
    ]);
    expect(out.leftOut).toEqual([{ reason: 'owner', count: 1, because: 'ownership rules are not cached for this repo' }, { reason: 'yours', count: 2, because: 'mergeability is not cached yet' }]);
    expect(out.other.map((x) => x.prKey)).toEqual([c.prKey]);
  });

  it('says nothing when nothing was left out', () => {
    const a = pr(1);
    expect(run([a], [match(a, ['requested'])]).leftOut).toEqual([]);
  });
});

describe('drafts (FR-022, AC-F02-1.5)', () => {
  const draft = (n: number, over: Partial<FocusCandidate> = {}): FocusCandidate => pr(n, { draft: true, ...over });

  it('leaves a draft out of Critical, every reason, Your PRs, the tiles and the count while the setting is off, and says how many', () => {
    const d1 = draft(1), d2 = { ...mine(2), draft: true }, d3 = draft(3), keep = pr(4);
    const out = run([d1, d2, d3, keep], [
      match(d1, [], [urgent()]), match(d2, ['yours']), match(d3, ['requested', 'raised', 'owner', 'mentioned']), match(keep, ['requested']),
    ]);
    expect(out.critical).toEqual([]);
    expect(keys(out.other)).toEqual([keep.prKey]);
    expect(out.tiles).toEqual(FOCUS_REASON_IDS.map((reason) => ({ reason, count: reason === 'requested' ? 1 : 0 })));
    expect(out.count).toBe(1);
    expect(out.hiddenDrafts).toBe(3);
  });

  it('does not count a draft among the PRs a reason left out', () => {
    const d = draft(1);
    expect(run([d], [match(d, [], [], [{ reason: 'yours', because: 'x' }])]).leftOut).toEqual([]);
  });

  it('lists a draft, labelled, when the setting is on, and counts none as hidden', () => {
    const d = draft(1);
    const out = run([d], [match(d, ['requested'])], {}, [], true);
    expect(out.other[0]?.draft).toBe(true);
    expect(out.hiddenDrafts).toBe(0);
    expect(out.count).toBe(1);
  });

  it('treats a record that does not say it is a draft as not a draft', () => {
    expect(selectCandidates([pr(1)], false)).toEqual({ open: [pr(1)], hiddenDrafts: 0 });
  });
});

describe('the answer is the API’s shape, and the rules hold for any input', () => {
  it('validates against the schema the web reads', () => {
    const a = pr(1), b = mine(2);
    const out = run([a, b], [match(a, ['requested', 'mentioned'], [urgent('today')]), match(b, ['yours'])], { away: { until: NOW + HOUR, backup: { id: 'p', name: 'Quinn Park' } } }, [{ id: 'x', label: 'Token expires', level: 'now', link: '#x' }]);
    expect(Value.Check(FocusResponse, out)).toBe(true);
  });

  it('never lists an entry with no reason and no urgency, never repeats a PR across Critical and Other, and counts what it lists, over 300 random inputs', () => {
    let seed = 7;
    const rnd = (): number => ((seed = (seed * 1664525 + 1013904223) % 4294967296) / 4294967296);
    const pick = <T>(xs: readonly T[]): T => xs[Math.floor(rnd() * xs.length)] as T;
    for (let round = 0; round < 300; round++) {
      const records = Array.from({ length: 1 + Math.floor(rnd() * 12) }, (_, i) => {
        const base = (rnd() < 0.3 ? mine : pr)(i + 1, { score: Math.floor(rnd() * 20) });
        return rnd() < 0.15 ? { ...base, draft: true } : base;
      });
      const matches = records.map((r) => match(r, FOCUS_REASON_IDS.filter(() => rnd() < 0.3), rnd() < 0.3 ? [urgent(pick(['now', 'today', 'soon'] as const))] : [], rnd() < 0.2 ? [{ reason: pick(FOCUS_REASON_IDS), because: 'a fact is unknown' }] : []));
      const snoozed = new Set(records.filter(() => rnd() < 0.2).map((r) => r.prKey));
      const hides = new Map(records.filter(() => rnd() < 0.2).map((r) => [`pr:${r.prKey}`, NOW + (rnd() < 0.5 ? 1 : -1)] as const));
      const awayHeld = new Set(records.filter(() => rnd() < 0.15).map((r) => r.prKey));
      const out = run(records, matches, { snoozed, hides, awayHeld }, rnd() < 0.3 ? [{ id: 'x', label: 'Token expires', level: 'today', link: '#x' }] : [], rnd() < 0.5);
      const crit = out.critical.flatMap((c) => (c.kind === 'pr' ? [c.prKey] : []));
      expect(crit.filter((k) => out.other.some((o) => o.prKey === k))).toEqual([]);
      for (const c of out.critical) if (c.kind === 'pr') expect(c.urgency.length).toBeGreaterThan(0);
      for (const o of out.other) expect(o.reasons.length).toBeGreaterThan(0);
      for (const k of [...crit, ...out.other.map((o) => o.prKey)]) expect(awayHeld.has(k)).toBe(false);
      expect(out.count).toBe(out.critical.length + out.other.length);
      for (const t of out.tiles) expect(t.count).toBe(out.other.filter((o) => o.reasons.some((r) => r.reason === t.reason)).length);
      expect(Value.Check(FocusResponse, out)).toBe(true);
    }
  });
});
