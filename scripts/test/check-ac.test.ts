import { describe, expect, it } from 'vitest';
import { checkAc, findTags, formatReport, parseProofDeclarations, parseSpecAcs, repoAc } from '../check-ac.js';

// Fixture tags are built in pieces so this file carries no stray tag of its own.
const tag = (id: string): string => `@${'AC'}-${id}`;
const acId = (id: string): string => `${'AC'}-${id}`;

const SPEC = [
  '# Spec',
  '',
  `- [ ] **${acId('F90-1.1')}** **Given** a, **when** b, **then** c.`,
  `- [X] **${acId('F90-1.2')}** **Given** a, **when** b, **then** c.`,
  `- **${acId('F90-2.1')}** **Given** a, **when** b, **then** c.`,
  `Text that mentions ${acId('F90-9.9')} but is not a definition.`,
  `- [ ] **${acId('F90-1.1')}** a repeated definition.`,
].join('\n');

describe('traceability report @AC-F00-8.3', () => {
  describe('parseSpecAcs', () => {
    it('reads each defined AC once, with its tick', () => {
      expect(parseSpecAcs(SPEC, 'specs/090-x/spec.md')).toEqual([
        { id: acId('F90-1.1'), spec: 'specs/090-x/spec.md', ticked: false },
        { id: acId('F90-1.2'), spec: 'specs/090-x/spec.md', ticked: true },
        { id: acId('F90-2.1'), spec: 'specs/090-x/spec.md', ticked: false },
      ]);
    });
  });

  describe('findTags', () => {
    it('finds each tag once in a file', () => {
      const text = `test('a ${tag('F90-1.1')}', () => {});\ntest('b ${tag('F90-1.1')} ${tag('F90-2.1')}', () => {});`;
      expect(findTags(text)).toEqual([acId('F90-1.1'), acId('F90-2.1')]);
    });
    it('ignores an AC id with no @', () => {
      expect(findTags(`// proves ${acId('F90-1.1')}`)).toEqual([]);
    });
  });

  describe('parseProofDeclarations', () => {
    it('reads declared proofs', () => {
      const json = JSON.stringify({ version: 1, proofs: { [acId('F90-1.1')]: [{ kind: 'check', ref: 'check:x' }] } });
      expect(parseProofDeclarations(json, 'ac-proof.json')).toEqual({
        proofs: [{ id: acId('F90-1.1'), kind: 'check', ref: 'check:x', file: 'ac-proof.json' }],
        deferred: [],
        measures: [],
        problems: [],
      });
    });
    it('rejects an unknown kind, a missing ref and invalid JSON', () => {
      const bad = JSON.stringify({ version: 1, proofs: { [acId('F90-1.1')]: [{ kind: 'e2e', ref: 'x' }, { kind: 'unit' }] } });
      const { problems } = parseProofDeclarations(bad, 'ac-proof.json');
      expect(problems.join('\n')).toMatch(/ac-proof\.json: .*F90-1\.1.*kind "e2e" is not unit, integration or check/);
      expect(problems.join('\n')).toMatch(/ac-proof\.json: .*F90-1\.1.*has no ref/);
      expect(parseProofDeclarations('{', 'ac-proof.json').problems[0]).toMatch(/ac-proof\.json is not valid JSON/);
    });
  });

  describe('deferred ACs and measures', () => {
    it('reads what a later milestone builds, and the proof a success measure stands on', () => {
      const json = JSON.stringify({ version: 1, proofs: {}, deferred: { [acId('F90-1.2')]: 'M2: arrives with reviewing' }, measures: { 'SC-001': [{ kind: 'integration', ref: 'server/test/a.test.ts' }] } });
      const parsed = parseProofDeclarations(json, 'ac-proof.json');
      expect(parsed.problems).toEqual([]);
      expect(parsed.deferred).toEqual([{ id: acId('F90-1.2'), reason: 'M2: arrives with reviewing', file: 'ac-proof.json' }]);
      expect(parsed.measures).toEqual([{ id: 'SC-001', kind: 'integration', ref: 'server/test/a.test.ts', file: 'ac-proof.json' }]);
    });

    it('wants a reason for a deferral and a kind and a ref for a measure', () => {
      const bad = JSON.stringify({ version: 1, proofs: {}, deferred: { [acId('F90-1.2')]: '' }, measures: { 'SC-001': [{ kind: 'visual', ref: 'x' }, { kind: 'unit' }] } });
      const { problems } = parseProofDeclarations(bad, 'ac-proof.json');
      expect(problems.join('\n')).toMatch(/deferred .*F90-1\.2 needs a reason/);
      expect(problems.join('\n')).toMatch(/measure SC-001: kind "visual" is not unit, integration, check or e2e/);
      expect(problems.join('\n')).toMatch(/measure SC-001: a unit proof has no ref/);
    });
  });

  describe('checkAc', () => {
    const acs = parseSpecAcs(SPEC, 'specs/090-x/spec.md');
    const base = {
      acs,
      tags: [] as { id: string; file: string }[],
      declared: [] as { id: string; kind: 'unit' | 'integration' | 'check'; ref: string; file: string }[],
      scripts: { 'check:x': 'tsx x.ts', ci: 'npm run lint && npm run check:x && npm run test' },
      read: (): string | undefined => undefined,
    };

    it('lists every AC, and flags the ones with no proof', () => {
      const { rows, problems } = checkAc(base);
      expect(problems).toEqual([]);
      expect(rows.map((r) => [r.id, r.status])).toEqual([
        [acId('F90-1.1'), 'unproven'],
        [acId('F90-1.2'), 'unproven'],
        [acId('F90-2.1'), 'unproven'],
      ]);
    });

    it('takes a tag under e2e/ as an e2e proof and a tag in other tests as a unit proof', () => {
      const { rows } = checkAc({
        ...base,
        tags: [
          { id: acId('F90-1.1'), file: 'e2e/focus/queue.spec.ts' },
          { id: acId('F90-1.2'), file: 'server/src/sections/focus/test/x.test.ts' },
        ],
      });
      expect(rows[0]).toMatchObject({ status: 'has-proof', proofs: [{ kind: 'e2e', ref: 'e2e/focus/queue.spec.ts' }] });
      expect(rows[1]?.proofs).toEqual([{ kind: 'unit', ref: 'server/src/sections/focus/test/x.test.ts' }]);
    });

    it('takes a declared check proof when the script exists and ci runs it', () => {
      const { rows, problems } = checkAc({ ...base, declared: [{ id: acId('F90-2.1'), kind: 'check', ref: 'check:x', file: 'ac-proof.json' }] });
      expect(problems).toEqual([]);
      expect(rows[2]).toMatchObject({ status: 'has-proof', proofs: [{ kind: 'check', ref: 'check:x' }] });
    });

    it('fails on a tag that names an AC no spec defines', () => {
      const { problems } = checkAc({ ...base, tags: [{ id: acId('F90-7.7'), file: 'e2e/a/b.spec.ts' }] });
      expect(problems).toHaveLength(1);
      expect(problems[0]).toMatch(/e2e\/a\/b\.spec\.ts: tag @AC-F90-7\.7 names an AC that no pulled spec defines\. Fix:/);
    });

    it('says "not pulled through spec-kit" when a tag or declaration names a feature that has no spec', () => {
      const tag = checkAc({ ...base, tags: [{ id: acId('F91-1.1'), file: 'e2e/a/b.spec.ts' }] });
      expect(tag.problems[0]).toMatch(/e2e\/a\/b\.spec\.ts: tag @AC-F91-1\.1 names feature F91, which is not pulled through spec-kit \(there is no specs\/091-\*\/spec\.md\)\. Fix: run \/speckit-github-pull F91/);
      const decl = checkAc({ ...base, declared: [{ id: acId('F91-1.1'), kind: 'check', ref: 'check:x', file: 'ac-proof.json' }] });
      expect(decl.problems[0]).toMatch(/AC-F91-1\.1 is declared but its feature F91 is not pulled through spec-kit \(run \/speckit-github-pull F91\)/);
      // A pulled feature with a wrong id keeps the plain message.
      expect(checkAc({ ...base, tags: [{ id: acId('F90-7.7'), file: 'e2e/a/b.spec.ts' }] }).problems[0]).not.toMatch(/spec-kit/);
    });

    it('fails on a declaration that names an AC no spec defines', () => {
      const { problems } = checkAc({ ...base, declared: [{ id: acId('F90-7.7'), kind: 'check', ref: 'check:x', file: 'ac-proof.json' }] });
      expect(problems[0]).toMatch(/ac-proof\.json: AC-F90-7\.7 is declared but no pulled spec defines it/);
    });

    it('fails on a check proof whose script does not exist or is not run by ci', () => {
      const missing = checkAc({ ...base, declared: [{ id: acId('F90-2.1'), kind: 'check', ref: 'check:nope', file: 'ac-proof.json' }] });
      expect(missing.problems[0]).toMatch(/AC-F90-2\.1: check proof "check:nope" is not a script in package\.json/);
      const notInCi = checkAc({ ...base, scripts: { 'check:x': 'x', ci: 'npm run lint' }, declared: [{ id: acId('F90-2.1'), kind: 'check', ref: 'check:x', file: 'ac-proof.json' }] });
      expect(notInCi.problems[0]).toMatch(/AC-F90-2\.1: check proof "check:x" is not run by the ci script/);
    });

    it('fails on a unit or integration proof whose file is missing or lacks the tag', () => {
      const declared = [{ id: acId('F90-1.1'), kind: 'integration' as const, ref: 'mocks/x/test/a.test.ts', file: 'ac-proof.json' }];
      expect(checkAc({ ...base, declared }).problems[0]).toMatch(/AC-F90-1\.1: integration proof "mocks\/x\/test\/a\.test\.ts" does not exist/);
      const lacking = checkAc({ ...base, declared, read: () => 'no tag here' });
      expect(lacking.problems[0]).toMatch(/AC-F90-1\.1: integration proof "mocks\/x\/test\/a\.test\.ts" does not carry the tag @AC-F90-1\.1/);
      const ok = checkAc({ ...base, declared, read: () => `it('x ${tag('F90-1.1')}')` });
      expect(ok.problems).toEqual([]);
      expect(ok.rows[0]?.proofs).toEqual([{ kind: 'integration', ref: 'mocks/x/test/a.test.ts' }]);
    });

    it('shows an AC a later milestone builds as deferred, not unproven, and an unknown deferred id as a problem', () => {
      const { rows, problems } = checkAc({ ...base, deferred: [{ id: acId('F90-1.2'), reason: 'M2', file: 'p.json' }] });
      expect(problems).toEqual([]);
      expect(rows.map((r) => r.status)).toEqual(['unproven', 'deferred', 'unproven']);
      expect(rows[1]?.deferredBecause).toBe('M2');
      expect(formatReport(rows, { verbose: false })).toMatch(/2 unproven, 1 deferred to a later milestone/);
      expect(checkAc({ ...base, deferred: [{ id: acId('F90-9.9'), reason: 'M2', file: 'p.json' }] }).problems.join('\n')).toMatch(/F90-9\.9 is deferred but names an AC that no pulled spec defines/);
    });

    it('fails on a measure whose proof does not exist, and takes one that does', () => {
      const missing = checkAc({ ...base, measures: [{ id: 'SC-001', kind: 'integration', ref: 'server/test/a.test.ts', file: 'p.json' }, { id: 'SC-002', kind: 'check', ref: 'check:none', file: 'p.json' }] });
      expect(missing.problems.join('\n')).toMatch(/measure SC-001: integration proof "server\/test\/a\.test\.ts" does not exist/);
      expect(missing.problems.join('\n')).toMatch(/measure SC-002: check proof "check:none" is not a script/);
      const ok = checkAc({ ...base, measures: [{ id: 'SC-001', kind: 'integration', ref: 'a.test.ts', file: 'p.json' }], read: () => 'x' });
      expect(ok.problems).toEqual([]);
    });

    it('takes an e2e spec as the proof of a measure, when the file exists and is under e2e/ (F05 T025, SC-003)', () => {
      const parsed = parseProofDeclarations(JSON.stringify({ version: 1, proofs: {}, measures: { 'SC-003': [{ kind: 'e2e', ref: 'e2e/facts/readiness.spec.ts' }] } }), 'p.json');
      expect(parsed.problems).toEqual([]);
      expect(parsed.measures).toEqual([{ id: 'SC-003', kind: 'e2e', ref: 'e2e/facts/readiness.spec.ts', file: 'p.json' }]);
      const entry = { id: 'SC-003', kind: 'e2e' as const, ref: 'e2e/facts/readiness.spec.ts', file: 'p.json' };
      expect(checkAc({ ...base, measures: [entry], read: () => undefined }).problems.join('\n')).toMatch(/measure SC-003: e2e proof "e2e\/facts\/readiness\.spec\.ts" does not exist/);
      expect(checkAc({ ...base, measures: [{ ...entry, ref: 'server/test/a.test.ts' }], read: () => 'x' }).problems.join('\n')).toMatch(/not under e2e\//);
      expect(checkAc({ ...base, measures: [entry], read: () => 'x' }).problems).toEqual([]);
    });

    it('counts a proof once however many sources name it', () => {
      const { rows } = checkAc({
        ...base,
        tags: [
          { id: acId('F90-1.1'), file: 'a.test.ts' },
          { id: acId('F90-1.1'), file: 'a.test.ts' },
        ],
      });
      expect(rows[0]?.proofs).toHaveLength(1);
    });
  });

  describe('formatReport', () => {
    const acs = parseSpecAcs(SPEC, 'specs/090-x/spec.md');
    const { rows } = checkAc({
      acs,
      tags: [{ id: acId('F90-1.1'), file: 'e2e/a/b.spec.ts' }],
      declared: [],
      scripts: {},
      read: () => undefined,
    });

    it('summarises counts by proof kind and names the ACs with none, with a warning for a ticked one', () => {
      const text = formatReport(rows, { verbose: false });
      expect(text).toMatch(/3 ACs in 1 spec: 1 with a proof \(e2e 1, unit 0, integration 0, check 0\), 2 unproven/);
      expect(text).toMatch(/unproven: AC-F90-1\.2, AC-F90-2\.1/);
      expect(text).toMatch(/ticked without a proof: AC-F90-1\.2/);
    });

    it('lists every AC when verbose', () => {
      const text = formatReport(rows, { verbose: true });
      expect(text).toMatch(/AC-F90-1\.1 +has-proof +e2e e2e\/a\/b\.spec\.ts/);
      expect(text).toMatch(/AC-F90-2\.1 +unproven/);
    });
  });

  describe('this repository', () => {
    const report = repoAc();

    it('has no orphan tag and no broken declaration', () => {
      expect(report.problems).toEqual([]);
    });

    it('proves AC-F00-3.1 and AC-F00-8.1 by check scripts', () => {
      const proofs = (id: string) => report.rows.find((r) => r.id === id)?.proofs ?? [];
      expect(proofs(acId('F00-3.1'))).toContainEqual({ kind: 'check', ref: 'check:adrs' });
      expect(proofs(acId('F00-8.1'))).toContainEqual({ kind: 'check', ref: 'check:sections' });
    });

    it('reads every AC of the F00 spec', () => {
      expect(report.rows.length).toBeGreaterThanOrEqual(20);
      expect(report.rows.every((r) => /^AC-F\d{2}-\d+\.\d+$/.test(r.id))).toBe(true);
    });
  });
});
