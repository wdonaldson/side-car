import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { criterionProblems } from '@prdash/contracts/kits/extension-shapes';
import type { Criterion } from '@prdash/contracts';
import { describe, expect, it } from 'vitest';
import { LIMITS, factsUsed, validateCriterion, validatePack } from './internal.js';
import { readBuiltinPack } from '../app/builtin.js';

// @AC-F00-2.5: views, urgency criteria, auto-review rules, risk tiers, bulk pre-filters and agent detectors are data, held to
// one schema and one validator, and the built-in defaults are a pack of them (packs/builtin.json). This section ships the
// schema and the validator; the fact catalogue and the evaluator that runs the criteria are F17's, and extend this.

const read = (rel: string): unknown => JSON.parse(readFileSync(fileURLToPath(new URL(`../../../../../${rel}`, import.meta.url)), 'utf8'));
const builtin = readBuiltinPack();

const urgency = (over: Record<string, unknown> = {}): Record<string, unknown> => ({
  schemaVersion: '1.0.0', id: 'urgency.sample', kind: 'urgency', version: 1, label: 'Sample', enabled: true,
  when: { fact: 'wait.onViewer', op: 'gte', value: 3 }, then: { urgency: 'soon' }, ...over,
});
const deep = (n: number): unknown => (n <= 1 ? { fact: 'size.files', op: 'gt', value: 1 } : { not: deep(n - 1) });
const wide = (n: number): unknown => ({ all: Array.from({ length: n }, () => ({ fact: 'size.files', op: 'gt', value: 1 })) });

describe('the built-in pack, packs/builtin.json', () => {
  const report = validatePack(builtin);

  it('is a valid pack: every criterion is accepted and none is rejected', () => {
    expect(report).toMatchObject({ ok: true, rejected: [] });
    if (report.ok) expect(report.accepted).toHaveLength(builtin.criteria.length);
  });

  it('holds the views, urgency criteria, auto-review rules, risk tiers, fast path, bulk pre-filter and agent detectors', () => {
    const by = (kind: string): string[] => builtin.criteria.filter((c) => c.kind === kind).map((c) => c.id);
    expect(by('view').filter((id) => !id.startsWith('view.focus.'))).toHaveLength(14); // the queue's views; the nine `view.focus.*` are Focus's reasons (F03 T006)
    expect(by('urgency')).toHaveLength(9); // the tenth, credential expiry, is a system alert source: code, not a PR criterion
    expect(by('auto-review')).toEqual(['autoreview.review-requests-to-me', 'autoreview.agent-prs-in-my-teams', 'autoreview.low-risk-fast-path', 'autoreview.re-review-on-push', 'autoreview.everything-in-chosen-repos']);
    expect(by('risk-tier')).toEqual(['risk.high', 'risk.medium', 'risk.low']); // first match wins, so the order is the rule
    expect(by('fast-path')).toHaveLength(1);
    expect(by('bulk-prefilter')).toHaveLength(1);
    expect(by('agent-detector').length).toBeGreaterThanOrEqual(4);
  });

  it('can only queue a run, never post: every auto-review rule is bound to change events, and backfill is off', () => {
    for (const c of builtin.criteria.filter((x) => x.kind === 'auto-review')) {
      expect(c.on, c.id).not.toHaveLength(0);
      expect(c.then, c.id).toMatchObject({ backfill: false });
      expect(Object.keys(c.then ?? {}), c.id).toEqual(['review', 'backfill']);
    }
  });

  it('keeps ai.* facts out of every guarded kind, and the rules that are off by default are off', () => {
    for (const c of builtin.criteria.filter((x) => ['risk-tier', 'fast-path', 'bulk-prefilter', 'agent-detector'].includes(x.kind))) expect(factsUsed(c).filter((f) => f.startsWith('ai.')), c.id).toEqual([]);
    const off = builtin.criteria.filter((c) => !c.enabled).map((c) => c.id);
    expect(off).toEqual(['urgency.re-requested-or-nudged', 'urgency.last-required-approval', 'urgency.unowned-agent-pr-closing', 'autoreview.everything-in-chosen-repos']);
  });

  it('is pack 3.0.0, and exactly the four platform views are locked', () => {
    expect((builtin as unknown as { packVersion: string }).packVersion).toBe('3.0.0');
    const locked = builtin.criteria.filter((c) => c.then?.['locked'] === true).map((c) => c.id);
    expect(locked).toEqual(['view.github', 'view.azure-devops', 'view.agent-authored', 'view.all-open']);
  });

  it('has unique ids, each at the schema it declares and the version pack 2 gave it', () => {
    const ids = builtin.criteria.map((c) => c.id);
    expect(new Set(ids).size).toBe(ids.length);
    // Pack 2.0.0 changed these (the fast path, the four locked platform views, and the three views corrected to say what the queue says); the rest are at 1.
    const atTwo = new Set(['fastpath.default', 'view.github', 'view.azure-devops', 'view.agent-authored', 'view.all-open', 'view.waiting-on-me', 'view.my-teams', 'view.my-prs-needing-action',
      // Pack 3.0.0 (F04 T015): the two dependency updaters are bots, not agents.
      'agent.dependabot', 'agent.renovate']);
    // Pack 2.1.0 made the fast path's line cap and file kinds parameters (its third version).
    for (const c of builtin.criteria) expect([c.schemaVersion, c.version], c.id).toEqual(['1.0.0', c.id === 'fastpath.default' ? 3 : atTwo.has(c.id) ? 2 : 1]);
  });

  it('@AC-F17-1.2 the fast path declares its line cap and file kinds as parameters with the defaults it had, so a scope can override them', () => {
    const fast = builtin.criteria.find((c) => c.id === 'fastpath.default') as unknown as { params: Record<string, { type: string; default: unknown; min?: number; max?: number }>; when: { all: Record<string, unknown>[] } };
    expect(fast.params).toEqual({ maxLines: { type: 'integer', default: 300, min: 1, max: 5000 }, kinds: { type: 'string[]', default: ['docs', 'test', 'lockfile'] } });
    const uses = JSON.stringify(fast.when);
    expect(uses).toContain('{"param":"maxLines"}');
    expect(uses).toContain('{"param":"kinds"}');
    expect(uses).not.toMatch(/"value":300|"docs"/);
  });

  it('names no organisation, person or path of the people who wrote it', () => {
    expect(JSON.stringify(builtin)).not.toMatch(/\/Users\/|@[a-z0-9-]+\.(com|org)/i);
  });
});

describe('the sample pack (fixtures/packs/sample.json) goes through the same validator', () => {
  it('is accepted', () => expect(validatePack(read('fixtures/packs/sample.json'))).toMatchObject({ ok: true, rejected: [] }));
});

describe('a criterion that may not be stored', () => {
  const refused: [string, Record<string, unknown>, RegExp, string | undefined][] = [
    ['a write key in then', urgency({ then: { urgency: 'now', approve: true } }), /then\.approve.*no criterion can post, approve, merge/, 'no-write'],
    ['a post in an auto-review then', urgency({ kind: 'auto-review', on: ['pr.opened'], then: { review: { model: 'tier', preset: 'x' }, post: true } }), /then\.post.*refused/, 'no-write'],
    ['backfill switched on in an auto-review', urgency({ id: 'autoreview.x', kind: 'auto-review', on: ['pr.opened'], then: { review: { model: 'tier', preset: 'x' }, backfill: true } }), /backfill/, 'no-backfill'],
    ['an auto-review without events', urgency({ id: 'autoreview.x', kind: 'auto-review', then: { review: { model: 'tier', preset: 'x' } } }), /needs the event kinds/, undefined],
    ['events on a kind that is not auto-review', urgency({ on: ['pr.opened'] }), /only for an auto-review/, undefined],
    ['an ai fact in a risk tier', urgency({ id: 'risk.x', kind: 'risk-tier', then: { tier: 'low' }, when: { fact: 'ai.highestSeverity', op: 'eq', value: 'low' } }), /may not use the ai fact "ai.highestSeverity"/, 'ai-quarantine'],
    ['an ai fact deep in a fast path', urgency({ id: 'fastpath.x', kind: 'fast-path', then: undefined, when: { all: [{ not: { fact: 'ai.state', op: 'eq', value: 'none' } }] } }), /ai fact "ai.state"/, 'ai-quarantine'],
    ['an ai fact that lowers a ranking flag', urgency({ id: 'ranking.x', kind: 'ranking-flag', then: { points: -3 }, when: { fact: 'ai.raised', op: 'eq', value: true } }), /may only raise/, 'ai-raise-only'],
    ['a condition 9 deep', urgency({ when: deep(LIMITS.depth + 1) }), /is 9 deep; the limit is 8/, undefined],
    ['a condition of 65 nodes', urgency({ when: wide(LIMITS.nodes) }), /has 65 nodes; the limit is 64/, undefined],
    ['a schema from a newer major', urgency({ schemaVersion: '2.0.0' }), /reads criteria schema 1\.x/, undefined],
    ['a parameter that is not declared', urgency({ when: { fact: 'wait.onViewer', op: 'gte', value: { param: 'days' } } }), /parameter "days" that params does not declare/, undefined],
    ['a default below its minimum', urgency({ params: { n: { type: 'integer', default: 0, min: 1 } } }), /params\.n\.default.*below min 1/, undefined],
    ['an unknown urgency', urgency({ then: { urgency: 'whenever' } }), /then\.urgency.*now, today, soon/, undefined],
    ['a then the kind does not have', urgency({ id: 'fastpath.x', kind: 'fast-path', then: { urgency: 'now' } }), /fast-path criterion has no then/, undefined],
    ['a then key outside the kind', urgency({ then: { urgency: 'now', colour: 'red' } }), /then\.colour: is not part of the urgency schema/, undefined],
    ['a view with no section', urgency({ id: 'view.x', kind: 'view', then: { order: 1 } }), /then\.section: is required/, undefined],
    ['an empty all', urgency({ when: { all: [] } }), /non-empty list/, undefined],
    ['a fact test with no value', urgency({ when: { fact: 'size.files', op: 'gt' } }), /when\.value.*required/, undefined],
    ['a kind that does not exist', urgency({ kind: 'alarm' }), /kind: must be one of view/, undefined],
    ['an id that is not a dotted name', urgency({ id: 'Sample' }), /id.*must look like/, undefined],
  ];

  it.each(refused)('%s', (_name, criterion, message, floor) => {
    const issues = validateCriterion(criterion);
    expect(issues.map((i) => `${i.path}: ${i.message}`).join('\n')).toMatch(message);
    if (floor) expect(issues.some((i) => i.floor === floor)).toBe(true);
  });

  it('agrees with the contract kit on every safety rule the kit checks, so the two cannot drift apart', () => {
    for (const [name, criterion] of refused) {
      if (/view|alarm|fast-path criterion has no then|then key outside|newer major|not a dotted|declared|minimum|empty all|no value/.test(name)) continue; // the section schema is richer than the kit's floor
      expect(criterionProblems(criterion).length, name).toBeGreaterThan(0);
    }
    expect(criterionProblems(urgency())).toEqual([]);
    expect(validateCriterion(urgency())).toEqual([]);
  });

  it('accepts a valid criterion of every kind with a then', () => {
    const base = { schemaVersion: '1.0.0', version: 1, enabled: true, label: 'x', when: { fact: 'size.files', op: 'gt', value: 1 } };
    for (const c of [
      { ...base, id: 'view.a', kind: 'view', then: { section: 'my-queue', order: 1, sort: 'age' } },
      { ...base, id: 'group.a', kind: 'group', then: { by: 'repo' } },
      { ...base, id: 'autoreview.a', kind: 'auto-review', on: ['pr.pushed'], then: { review: { model: 'tier', preset: 'p' }, backfill: false } },
      { ...base, id: 'risk.a', kind: 'risk-tier', then: { tier: 'high' } },
      { ...base, id: 'agent.a', kind: 'agent-detector', then: { agent: 'Bot', confidence: 0.5 } },
      { ...base, id: 'ranking.a', kind: 'ranking-flag', then: { points: 2 } },
      { ...base, id: 'bulk.a', kind: 'bulk-prefilter' },
    ]) expect(validateCriterion(c), c.id).toEqual([]);
  });

  it('checks facts and operators against a catalogue when it is given one, and does not when it is not', () => {
    const c = urgency({ when: { all: [{ fact: 'wait.onViewer', op: 'gte', value: 1 }, { fact: 'made.up', op: 'teleports', value: 1 }] } });
    expect(validateCriterion(c)).toEqual([]);
    const catalogue = { facts: new Set(['wait.onViewer']), ops: new Set(['gte']) };
    expect(validateCriterion(c, catalogue).map((i) => i.message)).toEqual(['"made.up" is not in the fact catalogue', '"teleports" is not a registered operator']);
  });

  it('lists the facts a criterion reads, once each and sorted', () => {
    expect(factsUsed(urgency({ when: { all: [{ fact: 'b', op: 'eq', value: 1 }, { not: { fact: 'a', op: 'eq', value: 1 } }, { anyFile: { fact: 'b', op: 'eq', value: 1 } }] } }) as unknown as Criterion)).toEqual(['a', 'b']);
  });
});

describe('importing a pack: the invalid criteria are listed and left out, and the rest apply', () => {
  const pack = (criteria: unknown[], over: Record<string, unknown> = {}): unknown => ({ packVersion: '1.0.0', schemaVersion: '1.0.0', facts: '>=1.0 <2', criteria, ...over });

  it('accepts the good ones and lists every reason for the bad one', () => {
    const r = validatePack(pack([urgency(), urgency({ id: 'urgency.bad', then: { urgency: 'now', merge: true }, when: deep(9) })]));
    expect(r.ok && r.accepted.map((c) => c.id)).toEqual(['urgency.sample']);
    expect(r.ok && r.rejected.map((i) => [i.criterionId, i.path])).toEqual([['urgency.bad', 'when'], ['urgency.bad', 'then.merge']]);
  });

  it('rejects a second criterion with an id the pack already used', () => {
    const r = validatePack(pack([urgency(), urgency({ label: 'Again' })]));
    expect(r.ok && r.accepted).toHaveLength(1);
    expect(r.ok && r.rejected).toEqual([{ criterionId: 'urgency.sample', path: 'id', message: 'is used by an earlier criterion in this pack' }]);
  });

  it('lets nothing in when the pack itself cannot be read', () => {
    for (const [what, raw, message] of [
      ['not an object', [], /JSON object/],
      ['no packVersion', pack([], { packVersion: 'one' }), /packVersion/],
      ['a newer schema major', pack([urgency()], { schemaVersion: '2.0.0' }), /reads criteria schema 1\.x/],
      ['no fact range', pack([], { facts: '' }), /facts/],
      ['criteria that is not a list', pack([], { criteria: {} }), /list of criteria/],
      ['too many criteria', pack(Array.from({ length: LIMITS.criteriaPerPack + 1 }, (_, i) => urgency({ id: `urgency.n${i}` }))), /limit is 200/],
    ] as const) {
      const r = validatePack(raw);
      expect(r.ok, what).toBe(false);
      expect(!r.ok && r.issues.map((i) => `${i.path} ${i.message}`).join('\n'), what).toMatch(message);
    }
  });
});
