import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import type { Manifest, Section } from '../check-sections.js';
import {
  assignOwners,
  checkOwnersFile,
  parseEpicAcs,
  parseEpicTitle,
  reduceBody,
  renderOwners,
  type Rules,
  type Snapshot,
} from '../ac-owners.js';

const section = (id: string, epics: string[]): Section => ({
  id,
  tier: 1,
  paths: [`server/src/sections/${id}`],
  dependsOn: [],
  epics,
  namespace: `prdash:${id}`,
  suites: { unit: id, proof: { kind: 'e2e', path: `e2e/${id}` } },
});

const manifest: Manifest = {
  version: 1,
  sections: [section('alpha', ['F90', 'F91']), section('beta', ['F91']), section('gamma', ['F92'])],
};

const ac = (id: string, then: string, tick = ' '): string => `- [${tick}] **AC-${id}** **Given** a, **when** b, **then** ${then}.`;

const snapshot = (over: Partial<Record<string, string>> = {}): Snapshot => ({
  version: 1,
  epics: [
    { epic: 'F90', number: 90, title: 'Epic: F90 One', body: over.F90 ?? [ac('F90-1.1', 'it works'), ac('F90-1.2', 'it also works')].join('\n') },
    { epic: 'F91', number: 91, title: 'Epic: F91 Two', body: over.F91 ?? [ac('F91-1.1', 'alpha does it'), ac('F91-2.1', 'beta does it'), ac('F91-2.2', 'beta again')].join('\n') },
    { epic: 'F92', number: 92, title: 'Epic: F92 Three', body: over.F92 ?? ac('F92-1.1', 'gamma does it') },
  ],
});

const rules = (list: Rules['rules']): Rules => ({ version: 1, rules: list });
const goodRules = rules([
  { match: 'AC-F91-1.*', section: 'alpha' },
  { match: 'AC-F91-2.*', section: 'beta' },
]);

describe('AC owners @AC-F00-1.2', () => {
  describe('parsing', () => {
    it('reads the feature id from an epic title, and nothing from other epics', () => {
      expect(parseEpicTitle('Epic: F01 Sources and sync')).toBe('F01');
      expect(parseEpicTitle('Epic: F18 App shell: navigation')).toBe('F18');
      expect(parseEpicTitle('Epic: M0 Foundations (stack)')).toBeUndefined();
    });

    it('reads every AC definition, keeps repeated ids, and ignores prose', () => {
      const body = [ac('F90-1.1', 'x'), ac('F90-1.1', 'again', 'X'), 'Prose that mentions AC-F90-9.9 in passing.', '- **US1 (P1)** a story'].join('\n');
      expect(parseEpicAcs(body).map((a) => a.id)).toEqual(['AC-F90-1.1', 'AC-F90-1.1']);
    });

    it('gives the then-clause as the summary, without markdown, cut to 100 characters', () => {
      const [first] = parseEpicAcs(`- [ ] **AC-F90-1.1** **Given** a, **when** b, **then** it shows \`x\` and ${'y'.repeat(200)}.`);
      expect(first?.summary).toBe(`it shows x and ${'y'.repeat(85)}`);
      expect(first?.summary).toHaveLength(100);
    });

    it('reduces an epic body to its AC lines, each cut to 300 characters', () => {
      const body = `# Title\n\nProse\n${ac('F90-1.1', 'z'.repeat(400))}\n\n- **US1** story\n${ac('F90-1.2', 'ok')}`;
      const reduced = reduceBody(body).split('\n');
      expect(reduced).toHaveLength(2);
      expect(reduced[0]).toHaveLength(300);
      expect(reduced[1]).toBe(ac('F90-1.2', 'ok'));
    });
  });

  describe('assignOwners', () => {
    it('gives an epic with one serving section to that section, and uses rules where there are several', () => {
      const { owners, problems } = assignOwners({ snapshot: snapshot(), rules: goodRules, manifest });
      expect(problems).toEqual([]);
      expect(owners.map((o) => [o.id, o.owner, o.via])).toEqual([
        ['AC-F90-1.1', 'alpha', 'only section'],
        ['AC-F90-1.2', 'alpha', 'only section'],
        ['AC-F91-1.1', 'alpha', 'rule AC-F91-1.*'],
        ['AC-F91-2.1', 'beta', 'rule AC-F91-2.*'],
        ['AC-F91-2.2', 'beta', 'rule AC-F91-2.*'],
        ['AC-F92-1.1', 'gamma', 'only section'],
      ]);
    });

    it('fails on an AC in an epic served by several sections when no rule names its owner', () => {
      const { problems } = assignOwners({ snapshot: snapshot(), rules: rules([{ match: 'AC-F91-1.*', section: 'alpha' }]), manifest });
      expect(problems).toHaveLength(2);
      expect(problems[0]).toMatch(/AC-F91-2\.1 has no owner: F91 is served by alpha, beta\. Fix: add a rule to docs\/architecture\/ac-owner-rules\.json/);
    });

    it('fails on an AC in an epic that no section serves', () => {
      const { problems } = assignOwners({ snapshot: snapshot(), rules: goodRules, manifest: { version: 1, sections: manifest.sections.filter((s) => s.id !== 'gamma') } });
      expect(problems).toEqual([expect.stringMatching(/AC-F92-1\.1 has no owner: no section lists F92 in its epics\. Fix: add F92 to the epics of the section that serves it \(sections\.json and docs\/architecture\.md\)/)]);
    });

    it('fails when a rule names a section that does not exist', () => {
      const { problems } = assignOwners({ snapshot: snapshot(), rules: rules([...goodRules.rules, { match: 'AC-F92-1.1', section: 'nope' }]), manifest });
      expect(problems.join('\n')).toMatch(/rule AC-F92-1\.1 names section "nope", which is not in sections\.json/);
    });

    it('fails when the owner does not list the epic', () => {
      const bad = rules([{ match: 'AC-F91-*', section: 'gamma' }]);
      const { problems } = assignOwners({ snapshot: snapshot(), rules: bad, manifest });
      expect(problems[0]).toMatch(/AC-F91-1\.1 is owned by gamma, which does not list F91 in its epics\. Fix: add F91 to gamma's epics \(sections\.json and docs\/architecture\.md\), or change the rule/);
    });

    it('fails on a rule that matches no AC', () => {
      const { problems } = assignOwners({ snapshot: snapshot(), rules: rules([...goodRules.rules, { match: 'AC-F91-9.*', section: 'alpha' }]), manifest });
      expect(problems).toEqual([expect.stringMatching(/rule AC-F91-9\.\* matches no AC\. Fix: remove it/)]);
    });

    it('fails on an AC id defined twice in one epic, naming the id and the epic', () => {
      const dup = snapshot({ F91: [ac('F91-1.1', 'alpha does it'), ac('F91-1.1', 'beta does the other thing')].join('\n') });
      const { problems } = assignOwners({ snapshot: dup, rules: rules([{ match: 'AC-F91-*', section: 'alpha' }]), manifest });
      expect(problems).toEqual(['AC-F91-1.1 is defined 2 times in F91. Fix: renumber all but one in the epic (AC ids are unique and never change meaning).']);
    });

    it('tolerates a repeated id only when it is listed as known, and fails when a known id is no longer repeated', () => {
      const dup = snapshot({ F91: [ac('F91-1.1', 'alpha does it'), ac('F91-1.1', 'beta does the other thing')].join('\n') });
      const base = { version: 1 as const, rules: [{ match: 'AC-F91-*', section: 'alpha' }] };
      const known = assignOwners({ snapshot: dup, rules: { ...base, knownDuplicates: ['AC-F91-1.1'] }, manifest });
      expect(known.problems).toEqual([]);
      expect(known.owners.filter((o) => o.id === 'AC-F91-1.1')).toHaveLength(2);
      const stale = assignOwners({ snapshot: snapshot(), rules: { ...goodRules, knownDuplicates: ['AC-F91-1.1'] }, manifest });
      expect(stale.problems).toEqual(['knownDuplicates lists AC-F91-1.1, which is not repeated in its epic. Fix: remove it from docs/architecture/ac-owner-rules.json.']);
    });

    it('takes the first matching rule', () => {
      const r = rules([{ match: 'AC-F91-1.1', section: 'beta' }, { match: 'AC-F91-*', section: 'alpha' }]);
      const { owners } = assignOwners({ snapshot: snapshot(), rules: r, manifest });
      expect(owners.find((o) => o.id === 'AC-F91-1.1')?.owner).toBe('beta');
    });
  });

  describe('renderOwners and checkOwnersFile', () => {
    const { owners } = assignOwners({ snapshot: snapshot(), rules: goodRules, manifest });
    const text = renderOwners(owners, snapshot(), goodRules);

    it('lists every AC with its owner, and the counts per section', () => {
      expect(text).toMatch(/6 ACs in 3 epics/);
      expect(text).toMatch(/\| AC-F91-2\.1 \| beta \| rule AC-F91-2\.\* \| beta does it \|/);
      expect(text).toMatch(/\| alpha \| 3 \|/);
      expect(text).toMatch(/## F91 Two \(#91\)/);
    });

    it('escapes a pipe in a summary', () => {
      const piped = snapshot({ F92: ac('F92-1.1', 'a | b') });
      const out = assignOwners({ snapshot: piped, rules: goodRules, manifest }).owners;
      expect(renderOwners(out, piped, goodRules)).toMatch(/a \\\| b/);
    });

    it('lists the known repeated ids so the epic can be fixed', () => {
      const dup = snapshot({ F91: [ac('F91-1.1', 'alpha does it'), ac('F91-1.1', 'again')].join('\n') });
      const r = { version: 1 as const, rules: [{ match: 'AC-F91-*', section: 'alpha' }], knownDuplicates: ['AC-F91-1.1'] };
      expect(renderOwners(assignOwners({ snapshot: dup, rules: r, manifest }).owners, dup, r)).toMatch(/## Known repeated AC ids[\s\S]*AC-F91-1\.1/);
    });

    it('is the same every time', () => {
      expect(renderOwners(owners, snapshot(), goodRules)).toBe(text);
    });

    it('accepts the committed file when it matches, and says how to refresh when it does not', () => {
      expect(checkOwnersFile(text, text)).toEqual([]);
      expect(checkOwnersFile(`${text}x`, text)).toEqual([expect.stringMatching(/docs\/architecture\/ac-owners\.md is out of date.*Fix: run `npm run ac-owners:refresh`/)]);
      expect(checkOwnersFile(undefined, text)[0]).toMatch(/does not exist/);
    });
  });

  describe('this repository', () => {
    const read = (p: string): string => readFileSync(new URL(`../../${p}`, import.meta.url), 'utf8');
    const snap = JSON.parse(read('docs/architecture/epics.snapshot.json')) as Snapshot;
    const ruleSet = JSON.parse(read('docs/architecture/ac-owner-rules.json')) as Rules;
    const real = assignOwners({ snapshot: snap, rules: ruleSet, manifest: JSON.parse(read('sections.json')) as Manifest });

    it('gives every AC of F01 to F18 an owning section', () => {
      expect(real.problems).toEqual([]);
      expect(new Set(real.owners.map((o) => o.epic)).size).toBe(18);
      expect(real.owners.length).toBeGreaterThan(200);
    });

    it('has a committed ac-owners.md that matches', () => {
      expect(checkOwnersFile(read('docs/architecture/ac-owners.md'), renderOwners(real.owners, snap, ruleSet))).toEqual([]);
    });
  });
});
