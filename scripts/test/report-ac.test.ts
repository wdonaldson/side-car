import { mkdtempSync, readFileSync, writeFileSync, mkdirSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import type { AcRow } from '../check-ac.js';
import { buildTrace, main, parsePlaywright, parseVitest, statusOf, traceJson, traceMarkdown, type TestResult } from '../report-ac.js';

// @AC-F00-8.3: the traceability report lists every AC of every pulled feature with its tests and a status, and flags the ones with none.

const row = (id: string, proofs: AcRow['proofs']): AcRow => ({ id, spec: 'specs/000-x/spec.md', ticked: false, proofs, status: proofs.length > 0 ? 'has-proof' : 'unproven' });
const t = (file: string, title: string, status: TestResult['status'] = 'passed'): TestResult => ({ file, title, status });

describe('the status of an AC', () => {
  const rows = [
    row('AC-F00-1.1', [{ kind: 'unit', ref: 'a/test/a.test.ts' }]),
    row('AC-F00-1.2', [{ kind: 'unit', ref: 'a/test/b.test.ts' }]),
    row('AC-F00-1.3', [{ kind: 'e2e', ref: 'e2e/x/c.spec.ts' }]),
    row('AC-F00-1.4', [{ kind: 'e2e', ref: 'e2e/x/d.spec.ts' }]),
    row('AC-F00-1.5', []),
    row('AC-F00-1.6', [{ kind: 'check', ref: 'check:docs' }]),
    row('AC-F00-1.7', [{ kind: 'unit', ref: 'a/test/e.test.ts' }, { kind: 'unit', ref: 'a/test/f.test.ts' }]),
  ];
  const results = [
    t('a/test/a.test.ts', 'one [AC-F00-1.1]'),
    t('a/test/a.test.ts', 'two [AC-F00-1.1]'),
    t('a/test/b.test.ts', 'fails [AC-F00-1.2]', 'failed'),
    t('a/test/b.test.ts', 'passes [AC-F00-1.2]'),
    t('e2e/x/c.spec.ts', 'only after a retry [AC-F00-1.3]', 'flaky'),
    t('e2e/x/d.spec.ts', 'was skipped [AC-F00-1.4]', 'skipped'),
    t('a/test/e.test.ts', 'ok [AC-F00-1.7]'),
    // the other file of 1.7 is not in the results: it did not run, but one proof did and passed
    t('e2e/x/orphan.spec.ts', 'names an AC no spec has [AC-F00-9.9]'),
  ];
  const trace = buildTrace(rows, results);
  const by = Object.fromEntries(trace.rows.map((r) => [r.id, r]));

  it('is proven when every test of its proof passed', () => {
    expect(by['AC-F00-1.1']?.status).toBe('proven');
    expect(by['AC-F00-1.1']?.proofs[0]?.runs).toEqual({ passed: 2, failed: 0, flaky: 0, skipped: 0 });
  });
  it('is failing when a test of its proof failed', () => expect(by['AC-F00-1.2']?.status).toBe('failing'));
  it('is flaky when a test passed only after a retry', () => expect(by['AC-F00-1.3']?.status).toBe('flaky'));
  it('is skipped when its tests did not run', () => expect(by['AC-F00-1.4']?.status).toBe('skipped'));
  it('is unproven when it has no proof, and says so', () => expect(by['AC-F00-1.5']).toMatchObject({ status: 'unproven', proofs: [] }));
  it('counts a check proof as run, because the gate runs it', () => expect(by['AC-F00-1.6']?.status).toBe('proven'));
  it('is proven when one proof ran and passed and another did not run', () => expect(by['AC-F00-1.7']?.status).toBe('proven'));
  it('lists a test tagged with an AC no spec defines as an orphan', () => {
    expect(by['AC-F00-9.9']).toMatchObject({ status: 'orphan', spec: '' });
    expect(by['AC-F00-9.9']?.proofs[0]).toMatchObject({ kind: 'e2e', ref: 'e2e/x/orphan.spec.ts' });
  });
  it('counts every status', () => expect(trace.summary).toEqual({ proven: 3, failing: 1, flaky: 1, skipped: 1, unproven: 1, orphan: 1 }));

  it('uses only the tests tagged with the AC when a file holds several ACs', () => {
    const shared = buildTrace([row('AC-F00-2.1', [{ kind: 'unit', ref: 'a/test/s.test.ts' }])], [t('a/test/s.test.ts', 'x [AC-F00-2.1]'), t('a/test/s.test.ts', 'another AC [AC-F00-2.2]', 'failed')]);
    expect(shared.rows[0]?.status).toBe('proven');
  });
  it('matches a Playwright path that is relative to its own folder', () => {
    const r = buildTrace([row('AC-F00-3.1', [{ kind: 'e2e', ref: 'e2e/shell/app.spec.ts' }])], [t('shell/app.spec.ts', '[AC-F00-3.1]')]);
    expect(r.rows[0]?.status).toBe('proven');
  });
  it('says no results were read when there were none', () => {
    const none = buildTrace(rows, []);
    expect(none.noResults).toBe(true);
    expect(none.rows.find((r) => r.id === 'AC-F00-1.1')?.status).toBe('skipped');
    expect(none.rows.find((r) => r.id === 'AC-F00-1.5')?.status).toBe('unproven');
    expect(traceMarkdown(none, '2026-01-01T00:00:00.000Z')).toMatch(/No test results were read/);
  });

  it('writes json and markdown with the status and the counts of each proof', () => {
    const json = JSON.parse(traceJson(trace, 'now')) as { summary: Record<string, number>; acs: { id: string; status: string }[] };
    expect(json.summary['failing']).toBe(1);
    expect(json.acs.map((a) => a.id)).toContain('AC-F00-9.9');
    const md = traceMarkdown(trace, 'now');
    expect(md).toMatch(/\| AC-F00-1\.2 \| specs\/000-x\/spec\.md \| failing \| unit: `a\/test\/b\.test\.ts` \(1 passed, 1 failed\) \|/);
    expect(md).toMatch(/\| AC-F00-1\.5 \| specs\/000-x\/spec\.md \| unproven \| none \|/);
    expect(md).toMatch(/\| AC-F00-9\.9 \| \(no spec\) \| orphan \|/);
  });
});

describe('statusOf', () => {
  const p = (status: 'passed' | 'failed' | 'flaky' | 'skipped') => ({ kind: 'unit' as const, ref: 'f', status, runs: { passed: 0, failed: 0, flaky: 0, skipped: 0 } });
  it('puts failing before flaky before proven before skipped', () => {
    expect(statusOf([p('passed'), p('failed'), p('flaky')])).toBe('failing');
    expect(statusOf([p('passed'), p('flaky')])).toBe('flaky');
    expect(statusOf([p('passed'), p('skipped')])).toBe('proven');
    expect(statusOf([p('skipped')])).toBe('skipped');
    expect(statusOf([])).toBe('unproven');
  });
});

describe('reading the runners\' reports', () => {
  it('reads Vitest\'s json: paths made relative, ancestors joined to the title, failed and skipped told apart', () => {
    const json = {
      testResults: [
        {
          name: '/repo/server/test/a.test.ts',
          assertionResults: [
            { ancestorTitles: ['AC-F00-1.1 group'], title: 'works', status: 'passed' },
            { ancestorTitles: [], title: 'breaks', status: 'failed' },
            { ancestorTitles: [], title: 'later', status: 'pending' },
            { ancestorTitles: [], title: 'retried', status: 'passed', retryCount: 2 },
          ],
        },
      ],
    };
    expect(parseVitest(json, '/repo')).toEqual([
      { file: 'server/test/a.test.ts', title: 'AC-F00-1.1 group works', status: 'passed' },
      { file: 'server/test/a.test.ts', title: 'breaks', status: 'failed' },
      { file: 'server/test/a.test.ts', title: 'later', status: 'skipped' },
      { file: 'server/test/a.test.ts', title: 'retried', status: 'flaky' },
    ]);
  });

  it('reads Playwright\'s json: nested describes are in the title, one result per project, flaky and skipped kept', () => {
    const json = {
      suites: [
        {
          title: 'shell/app.spec.ts',
          file: 'e2e/shell/app.spec.ts',
          specs: [],
          suites: [
            {
              title: 'app shell [AC-F18-1.1]',
              file: 'e2e/shell/app.spec.ts',
              specs: [
                { title: 'opens', file: 'e2e/shell/app.spec.ts', tests: [{ projectName: 'shell-phone', status: 'expected' }, { projectName: 'shell-tablet', status: 'flaky' }, { projectName: 'shell-desktop', status: 'skipped' }] },
                { title: 'breaks', file: 'e2e/shell/app.spec.ts', tests: [{ projectName: 'shell-phone', status: 'unexpected' }] },
              ],
            },
          ],
        },
      ],
    };
    const r = parsePlaywright(json);
    expect(r.map((x) => x.status)).toEqual(['passed', 'flaky', 'skipped', 'failed']);
    expect(r[0]).toEqual({ file: 'e2e/shell/app.spec.ts', title: 'app shell [AC-F18-1.1] opens', status: 'passed' });
  });
});

describe('npm run report:ac', () => {
  it('writes the two report files from result files, and exits 1 when an AC is failing', () => {
    const root = mkdtempSync(join(tmpdir(), 'prdash-report-ac-'));
    try {
      mkdirSync(join(root, 'specs/000-x'), { recursive: true });
      mkdirSync(join(root, 'a/test'), { recursive: true });
      writeFileSync(join(root, 'package.json'), JSON.stringify({ scripts: { ci: 'echo' } }));
      writeFileSync(join(root, 'specs/000-x/spec.md'), '- **AC-F00-1.1** Given a, when b, then c.\n- **AC-F00-1.2** Given d, when e, then f.\n');
      writeFileSync(join(root, 'a/test/a.test.ts'), '// @' + "AC-F00-1.1\nit('x', () => {});\n");
      const vitest = join(root, 'v.json');
      writeFileSync(vitest, JSON.stringify({ testResults: [{ name: `${root}/a/test/a.test.ts`, assertionResults: [{ ancestorTitles: [], title: 'x [AC-F00-1.1]', status: 'failed' }] }] }));
      const out = join(root, 'out');
      expect(main(['--vitest', vitest, '--playwright', join(root, 'none.json'), '--out', out], `${root}/`)).toBe(1);
      const json = JSON.parse(readFileSync(join(out, 'ac-traceability.json'), 'utf8')) as { summary: Record<string, number> };
      expect(json.summary).toMatchObject({ failing: 1, unproven: 1 });
      expect(readFileSync(join(out, 'ac-traceability.md'), 'utf8')).toMatch(/\| AC-F00-1\.2 \|.*\| unproven \| none \|/);
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });
});
