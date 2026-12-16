import { mkdirSync, mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { checkThreatModel, checkThreats, scanTestIds, STRIDE, SURFACES } from '../check-threats.js';

const row = (cells: string[]): string => `| ${cells.join(' | ')} |`;

/** A complete, valid model: one threat per surface and STRIDE category, and every structural principle. */
function model(over: { threat?: (surface: string, category: string, n: number) => string[]; structural?: string[][] } = {}): string {
  const lines = ['# Threat model', '', '## Threats', '', row(['ID', 'Surface', 'STRIDE', 'Threat', 'Control', 'Test']), row(['---', '---', '---', '---', '---', '---'])];
  let n = 0;
  for (const surface of SURFACES) {
    for (const category of STRIDE) {
      n += 1;
      lines.push(row(over.threat?.(surface, category, n) ?? [`T${n}`, surface, category, `threat ${n}`, `control ${n}`, `\`@TM-OK-${n}\``]));
    }
  }
  lines.push('', '## Structural controls', '', row(['Principle', 'Rule', 'Mechanism', 'Control', 'Where', 'Test']), row(['---', '---', '---', '---', '---', '---']));
  const structural = over.structural ?? [
    ['IV', 'no post without a click', 'type, single code path', 'ActionContext', '`actions`', '`@TM-OK-1`'],
    ['V.1', 'secrets', 'type', 'Secret', '`core`', '`@TM-OK-1`'],
    ['V.2', 'checkout', 'boundary', 'worktree root', '`workspace`', '`@TM-OK-1`'],
    ['V.3', 'PR content', 'boundary', 'tool allowlist', '`agent-runner`', '`@TM-OK-1`'],
    ['V.4', 'loopback', 'single code path', 'launch guard', '`service`', '`@TM-OK-1`'],
  ];
  for (const s of structural) lines.push(row(s));
  return lines.join('\n');
}

const everyTest = new Set(Array.from({ length: SURFACES.length * STRIDE.length }, (_, i) => `TM-OK-${i + 1}`));

describe('checkThreatModel @AC-F00-4.1', () => {
  it('accepts a model that covers every surface and category, with existing tests', () => {
    expect(checkThreatModel(model(), everyTest)).toEqual([]);
  });

  it('names the surface and category that has no threat', () => {
    const doc = model().split('\n').filter((l) => !(l.includes('| Credentials |') && l.includes('| Repudiation |'))).join('\n');
    expect(checkThreatModel(doc, everyTest)).toEqual(['Threats: no threat for Credentials / Repudiation. Fix: add a row, or explain in a row why the category is met by another control.']);
  });

  it('rejects an unknown surface or category, and a repeated id', () => {
    const doc = model({ threat: (s, c, n) => (n === 1 ? ['T1', 'Mars', c, 't', 'c', '`@TM-OK-1`'] : n === 2 ? ['T1', s, 'Fun', 't', 'c', '`@TM-OK-2`'] : [`T${n}`, s, c, 't', 'c', `\`@TM-OK-${n}\``]) });
    const problems = checkThreatModel(doc, everyTest);
    expect(problems).toContain('Threats: T1 has unknown surface "Mars". Fix: use one of ' + SURFACES.join(', ') + '.');
    expect(problems).toContain('Threats: T1 has unknown STRIDE category "Fun". Fix: use one of ' + STRIDE.join(', ') + '.');
    expect(problems.some((p) => p.includes('T1 is used by more than one row'))).toBe(true);
  });

  it('requires a control and a test on every row', () => {
    const doc = model({ threat: (s, c, n) => [`T${n}`, s, c, 't', n === 3 ? '' : 'c', n === 4 ? 'none' : `\`@TM-OK-${n}\``] });
    const problems = checkThreatModel(doc, everyTest);
    expect(problems).toContain('Threats: T3 names no control. Fix: say what stops or limits the threat.');
    expect(problems).toContain('Threats: T4 names no test id. Fix: write `@TM-...` for an existing test, or `@TM-... (planned #N)` with the issue that will add it.');
  });

  it('fails on a test id that no test carries and that is not planned', () => {
    const problems = checkThreatModel(model(), new Set([...everyTest].filter((t) => t !== 'TM-OK-7')));
    expect(problems).toEqual(['Threats: T7 names @TM-OK-7, which no test carries. Fix: add the tag to its test name, or mark it `(planned #N)` with the issue that will add it.']);
  });

  it('accepts a planned test with an issue, and fails when a planned test now exists', () => {
    const planned = model({ threat: (s, c, n) => [`T${n}`, s, c, 't', 'c', n === 7 ? '`@TM-LATER` (planned #106)' : `\`@TM-OK-${n}\``] });
    expect(checkThreatModel(planned, new Set([...everyTest].filter((t) => t !== 'TM-OK-7')))).toEqual([]);
    const stale = checkThreatModel(planned, new Set([...everyTest, 'TM-LATER']));
    expect(stale).toEqual(['Threats: T7 marks @TM-LATER planned (#106), but a test carries it. Fix: remove "(planned #106)".']);
  });

  it('fails on a planned test without an issue', () => {
    const doc = model({ threat: (s, c, n) => [`T${n}`, s, c, 't', 'c', n === 2 ? '`@TM-LATER` (planned)' : `\`@TM-OK-${n}\``] });
    expect(checkThreatModel(doc, everyTest)).toEqual(['Threats: T2 names @TM-LATER, which no test carries. Fix: add the tag to its test name, or mark it `(planned #N)` with the issue that will add it.']);
  });

  it('fails when the threats table is missing', () => {
    expect(checkThreatModel('# Threat model\n', everyTest)[0]).toMatch(/no threats table/);
  });
});

describe('structural controls @AC-F00-4.2', () => {
  it('requires a row for principle IV and each of the four principle V rules', () => {
    const doc = model({ structural: [['IV', 'r', 'type', 'c', 'w', '`@TM-OK-1`'], ['V.1', 'r', 'type', 'c', 'w', '`@TM-OK-1`']] });
    const problems = checkThreatModel(doc, everyTest);
    expect(problems).toEqual([
      'Structural controls: no row for V.2. Fix: add the control for that rule of principle V.',
      'Structural controls: no row for V.3. Fix: add the control for that rule of principle V.',
      'Structural controls: no row for V.4. Fix: add the control for that rule of principle V.',
    ]);
  });

  it('requires the mechanism to be a type, a boundary or a single code path, not a convention', () => {
    const doc = model({ structural: [['IV', 'r', 'code review', 'c', 'w', '`@TM-OK-1`'], ['V.1', 'r', 'type', 'c', 'w', '`@TM-OK-1`'], ['V.2', 'r', 'boundary', 'c', 'w', '`@TM-OK-1`'], ['V.3', 'r', 'boundary', 'c', 'w', '`@TM-OK-1`'], ['V.4', 'r', 'single code path', 'c', 'w', '`@TM-OK-1`']] });
    expect(checkThreatModel(doc, everyTest)).toEqual(['Structural controls: IV has mechanism "code review". Fix: use type, boundary or single code path (a convention is not enough).']);
  });

  it('requires a test that exists or is planned for each structural control', () => {
    const doc = model({ structural: [['IV', 'r', 'type', 'c', 'w', '`@TM-NOPE`'], ['V.1', 'r', 'type', 'c', 'w', ''], ['V.2', 'r', 'boundary', 'c', 'w', '`@TM-OK-1`'], ['V.3', 'r', 'boundary', 'c', 'w', '`@TM-OK-1`'], ['V.4', 'r', 'single code path', 'c', 'w', '`@TM-OK-1`']] });
    const problems = checkThreatModel(doc, everyTest);
    expect(problems).toContain('Structural controls: IV names @TM-NOPE, which no test carries. Fix: add the tag to its test name, or mark it `(planned #N)` with the issue that will add it.');
    expect(problems).toContain('Structural controls: V.1 names no test id. Fix: write `@TM-...` for an existing test, or `@TM-... (planned #N)` with the issue that will add it.');
  });
});

describe('scanTestIds', () => {
  it('reads @TM- ids from test names in test, spec and kit files only, outside node_modules and its own fixtures', () => {
    const root = mkdtempSync(join(tmpdir(), 'threats-'));
    const put = (path: string, text: string): void => {
      mkdirSync(join(root, path, '..'), { recursive: true });
      writeFileSync(join(root, path), text);
    };
    put('server/a.test.ts', "it('x @TM-ONE', () => {}); it('y @TM-TWO @AC-F00-4.1', () => {});");
    put('e2e/b.spec.ts', "test('z @TM-THREE', () => {});");
    put('server/not-a-test.ts', '// @TM-NOPE');
    put('packages/x/kit.kit.ts', "it('k @TM-KIT', () => {});");
    put('scripts/test/check-threats.test.ts', "it('fixture @TM-FIXTURE', () => {});");
    put('scripts/test/other.test.ts', "it('real @TM-SCRIPT', () => {});");
    put('server/node_modules/d.test.ts', "it('@TM-DEP', () => {});");
    put('docs/threat-model.md', '`@TM-DOC`');
    expect([...scanTestIds(root)].sort()).toEqual(['TM-KIT', 'TM-ONE', 'TM-SCRIPT', 'TM-THREE', 'TM-TWO']);
  });
});

describe('this repository', () => {
  it('has a threat model whose tests exist or are planned @AC-F00-4.1 @AC-F00-4.2', () => {
    expect(checkThreats(fileURLToPath(new URL('../../', import.meta.url)))).toEqual([]);
  });
});
