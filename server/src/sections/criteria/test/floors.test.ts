import { describe, expect, it } from 'vitest';
import { GUARDED_KINDS, validateCriterion, applyFloor, bulkEligibility, checkFloor, floorTier, floors, withFloor } from './internal.js';
import { snap } from './helpers.js';

// F17 T005 (AC-F17-4.1, 4.2, 4.3): the floors are code applied after every criterion; a criterion can only narrow.

const CLEAN = {
  'author.type': 'human', 'risk.tier': 'low', 'review.allFilesViewed': true, 'checks.required': 'passing',
  'ai.openFindings': 0, 'content.newInstallScripts': false, 'content.newDependencies': 0, 'content.ciConfigChanged': false,
};

describe('the floors listed for the editor', () => {
  it('are the five guarded kinds plus the AI quarantine, the approve gate and the no-write rule, each with words', () => {
    expect(floors().map((f) => f.id)).toEqual(['fast-path', 'bulk-prefilter', 'risk-tier', 'auto-review', 'urgency', 'ai-quarantine', 'approve-gate', 'no-write']);
    for (const f of floors()) expect(f.text.length).toBeGreaterThan(20);
    expect([...GUARDED_KINDS].sort()).toEqual(['auto-review', 'bulk-prefilter', 'fast-path', 'risk-tier', 'urgency']);
  });
});

describe('a refusal names a floor the editor lists', () => {
  it('every floor id a save can be refused with is in the list, so the editor says it in words', () => {
    const listed = new Set(floors().map((f) => f.id));
    const base = { schemaVersion: '1.0.0', id: 'fastpath.custom.x', kind: 'fast-path', label: 'x', when: { fact: 'ai.state', op: 'eq', value: 'none' } };
    const named = [
      ...validateCriterion(base),
      ...validateCriterion({ ...base, kind: 'urgency', when: { fact: 'size.linesChanged', op: 'lte', value: 1 }, then: { urgency: 'soon', post: true } }),
    ].flatMap((i) => (i.floor === undefined ? [] : [i.floor]));
    expect(named).toEqual(expect.arrayContaining(['ai-quarantine', 'no-write']));
    for (const id of named) expect(listed.has(id), id).toBe(true);
  });
});

describe('the fast-path floor', () => {
  it('lets a PR with no AI facts through, and removes one with an open finding', () => {
    expect(applyFloor('fast-path', true, snap({}))).toBe(true);
    expect(applyFloor('fast-path', true, snap({ 'ai.openFindings': 0 }))).toBe(true);
    expect(applyFloor('fast-path', true, snap({ 'ai.openFindings': 2 }))).toBe(false);
  });

  it('never adds a PR: a user answer of false or unknown is not made true, whatever the AI says', () => {
    for (const findings of [undefined, 0, 1, 5]) {
      const s = snap(findings === undefined ? {} : { 'ai.openFindings': findings });
      expect(applyFloor('fast-path', false, s)).toBe(false);
      expect(applyFloor('fast-path', 'unknown', s)).not.toBe(true);
    }
  });
});

describe('the bulk floor (AC-F17-4.3)', () => {
  it('lets a clean human-authored low-risk PR through', () => {
    expect(bulkEligibility(snap(CLEAN))).toEqual({ eligible: true, reasons: [] });
  });

  it.each([
    ['an agent-authored PR', { 'author.type': 'agent' }, /human-authored/],
    ['a bot PR', { 'author.type': 'bot' }, /human-authored/],
    ['a medium-risk PR', { 'risk.tier': 'medium' }, /low risk/],
    ['a high-risk PR', { 'risk.tier': 'high' }, /low risk/],
    ['a PR with files not viewed', { 'review.allFilesViewed': false }, /every file viewed/],
    ['a PR with failing checks', { 'checks.required': 'failing' }, /checks passing/],
    ['a PR with an open AI finding', { 'ai.openFindings': 1 }, /AI findings/],
    ['a new install script', { 'content.newInstallScripts': true }, /install scripts/],
    ['a new dependency', { 'content.newDependencies': 2 }, /dependencies/],
    ['a CI change', { 'content.ciConfigChanged': true }, /CI or permission/],
  ])('refuses %s, with the reason', (_n, over, reason) => {
    const r = bulkEligibility(snap({ ...CLEAN, ...over }));
    expect(r.eligible).toBe(false);
    expect(r.reasons.join(' ')).toMatch(reason);
  });

  it('refuses when a needed fact is unknown, so a missing fact never makes a PR eligible, but not when only AI is absent', () => {
    for (const k of Object.keys(CLEAN).filter((x) => x !== 'ai.openFindings')) {
      const { [k]: _gone, ...rest } = CLEAN as Record<string, unknown>;
      void _gone;
      expect(bulkEligibility(snap(rest)).eligible, `without ${k}`).toBe(false);
    }
    const { 'ai.openFindings': _ai, ...noAi } = CLEAN;
    void _ai;
    expect(bulkEligibility(snap(noAi)).eligible).toBe(true);
  });

  it('is a property: over every combination of the floor facts, true needs the floor, and a user filter that matches everything cannot beat it', () => {
    const domain: Record<string, unknown[]> = {
      'author.type': ['human', 'bot', 'agent', undefined], 'risk.tier': ['low', 'medium', 'high', undefined], 'review.allFilesViewed': [true, false, undefined],
      'checks.required': ['passing', 'failing', 'pending', 'none', undefined], 'ai.openFindings': [0, 2, undefined],
      'content.newInstallScripts': [true, false, undefined], 'content.newDependencies': [0, 2, undefined], 'content.ciConfigChanged': [true, false, undefined],
    };
    const keys = Object.keys(domain);
    let combos = 0;
    const walk = (i: number, facts: Record<string, unknown>): void => {
      if (i === keys.length) {
        combos++;
        const allows =
          facts['author.type'] === 'human' && facts['risk.tier'] === 'low' && facts['review.allFilesViewed'] === true && facts['checks.required'] === 'passing' &&
          (facts['ai.openFindings'] === undefined || facts['ai.openFindings'] === 0) && facts['content.newInstallScripts'] === false && facts['content.newDependencies'] === 0 && facts['content.ciConfigChanged'] === false;
        expect(applyFloor('bulk-prefilter', true, snap(facts))).toBe(allows);
        expect(applyFloor('bulk-prefilter', 'unknown', snap(facts))).not.toBe(true);
        expect(applyFloor('bulk-prefilter', false, snap(facts))).toBe(false);
        return;
      }
      const k = keys[i] as string;
      for (const v of domain[k] as unknown[]) walk(i + 1, v === undefined ? facts : { ...facts, [k]: v });
    };
    walk(0, {});
    expect(combos).toBe(4 * 4 * 3 * 5 * 3 * 3 * 3 * 3);
  });
});

describe('the other floors', () => {
  it('auto-review: a backfill event starts no run unless backfill is on', () => {
    expect(applyFloor('auto-review', true, snap({ 'event.backfill': false }))).toBe(true);
    expect(applyFloor('auto-review', true, snap({ 'event.backfill': true }))).toBe(false);
    expect(applyFloor('auto-review', true, snap({ 'event.backfill': true }), { backfillOptIn: true })).toBe(true);
  });

  it('auto-review: an unknown or missing backfill state refuses, like every other floor (#604)', () => {
    expect(applyFloor('auto-review', true, snap({ 'event.backfill': 'unknown' }))).toBe(false);
    expect(applyFloor('auto-review', true, snap({}))).toBe(false);
    expect(checkFloor('auto-review', snap({})).reasons).toEqual(['not a backfill event (or backfill is on)']);
    expect(checkFloor('auto-review', snap({})).trace?.facts).toEqual({ 'event.backfill': 'unknown' });
    expect(applyFloor('auto-review', true, snap({}), { backfillOptIn: true })).toBe(true);
    expect(applyFloor('auto-review', false, snap({}))).toBe(false);
  });

  it('risk tier: a placeholder that returns the rule tier; the real proof belongs to the first code that composes a tier (#604)', () => {
    expect(checkFloor('risk-tier', snap({})).holds).toBe(true);
    expect(floorTier('high', 'low')).toBe('high');
    expect(floorTier('low', 'high')).toBe('low');
  });

  it('a kind with no per-PR floor passes the answer through unchanged', () => {
    for (const a of [true, false, 'unknown'] as const) {
      expect(applyFloor('view', a, snap({}))).toBe(a);
      expect(applyFloor('urgency', a, snap({}))).toBe(a);
      expect(applyFloor('risk-tier', a, snap({}))).toBe(a);
    }
  });
});

describe('the floor in the explanation', () => {
  const userTrace = { node: 'when', result: true as const, facts: { 'risk.tier': 'low' }, text: 'Risk tier is low (it is low)' };

  it('adds a floor node that says what was left out, and flips the answer', () => {
    const t = withFloor('bulk-prefilter', userTrace, snap({ ...CLEAN, 'author.type': 'agent' }));
    expect(t.result).toBe(false);
    expect(t.floor).toBe('bulk-prefilter');
    expect(t.text).toMatch(/Left out: human-authored, so approve agent and bot PRs one at a time/);
    expect(t.children).toHaveLength(2);
    expect(t.children?.[1]?.floor).toBe('bulk-prefilter');
  });

  it('keeps the answer and shows the floor as held when it allows', () => {
    const t = withFloor('bulk-prefilter', userTrace, snap(CLEAN));
    expect(t.result).toBe(true);
    expect(t.floor).toBeUndefined();
    expect(t.children?.[1]?.text).toMatch(/^Floor:/);
  });

  it('leaves a trace alone for a kind with no per-PR floor', () => {
    expect(withFloor('view', userTrace, snap({}))).toBe(userTrace);
    expect(checkFloor('view', snap({})).trace).toBeUndefined();
  });
});
