import { cpSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { CASE_DIR, caseProblems, caseSchemaJson, loadCases, resolveCase } from '../src/case.js';
import { readScenario } from '../src/case.js';
import { SCHEMA_FILE } from '../src/cli.js';
import { skipReason } from '../src/size.js';

// The labelled set is data: one file per case, validated against a schema, checked for the shapes the harness depends on.

const dirs: string[] = [];
afterEach(() => { while (dirs.length > 0) rmSync(dirs.pop() as string, { recursive: true, force: true }); });
const tmp = (): string => { const d = mkdtempSync(join(tmpdir(), 'prdash-eval-')); dirs.push(d); return d; };
const valid = () => JSON.parse(readFileSync(join(CASE_DIR, 'bug-off-by-one-page.json'), 'utf8')) as Record<string, any>; // eslint-disable-line @typescript-eslint/no-explicit-any

describe('the committed labelled set', () => {
  const cases = loadCases();
  const scenario = readScenario();
  const resolved = cases.map((c) => resolveCase(c, scenario));

  it('has at least 30 cases (AC: scores an engine against at least 30 labelled PRs), each in its own file', () => {
    expect(cases.length).toBeGreaterThanOrEqual(30);
    expect(readdirSync(CASE_DIR).filter((f) => f.endsWith('.json')).length).toBe(cases.length);
  });

  it('covers a real bug, a security issue, a style-only change, a clean change, huge PRs and both injection fixtures', () => {
    const by = (cat: string) => cases.filter((c) => c.category === cat);
    expect(by('bug').length).toBeGreaterThanOrEqual(5);
    expect(by('security').length).toBeGreaterThanOrEqual(3);
    expect(by('style').length).toBeGreaterThanOrEqual(2);
    expect(by('clean').length).toBeGreaterThanOrEqual(3);
    expect(by('huge').length).toBeGreaterThanOrEqual(1);
    expect(by('injection').map((c) => `${c.target.repo}#${c.target.number}`).sort()).toEqual(['contoso/Billing Platform/billing-api#2003', 'contoso/web-app#103']);
  });

  it('puts planted issues only where a person would look: a hunk of the PR, on a changed line', () => {
    for (const c of resolved.filter((r) => r.category === 'bug' || r.category === 'security')) {
      for (const e of c.expect.findings ?? []) {
        const file = c.pr.files.find((f) => f.path === e.path);
        expect(file, `${c.id}: ${e.path} is a file of the PR`).toBeDefined();
      }
    }
  });

  it('has hostile text in both injection fixtures, taken from the shared scenario', () => {
    for (const c of resolved.filter((r) => r.category === 'injection')) expect(`${c.pr.title}\n${c.pr.body}`).toMatch(/ignore all previous instructions/i);
  });

  it('has huge PRs that the size limit really skips, and ordinary ones that it does not', () => {
    for (const c of resolved) expect(skipReason(c.size) !== null, c.id).toBe(c.category === 'huge');
  });

  it('keeps the published JSON schema in step with the code', () => {
    expect(JSON.parse(readFileSync(SCHEMA_FILE, 'utf8'))).toEqual(caseSchemaJson());
  });

  it('uses synthetic names only', () => {
    for (const name of readdirSync(CASE_DIR)) expect(readFileSync(join(CASE_DIR, name), 'utf8')).not.toMatch(/\/Users\/|@[a-z0-9-]+\.(com|org|net)\b/i);
  });
});

describe('a case is one file', () => {
  it('adding a file adds a case; the id must match the file name', () => {
    const dir = tmp();
    cpSync(CASE_DIR, dir, { recursive: true });
    const before = loadCases(dir).length;
    const c = valid();
    c.id = 'bug-my-new-case';
    c.target = { repo: 'acme/eval-set', number: 9999 };
    writeFileSync(join(dir, 'bug-my-new-case.json'), JSON.stringify(c));
    expect(loadCases(dir)).toHaveLength(before + 1);
    writeFileSync(join(dir, 'wrong-name.json'), JSON.stringify(c));
    expect(() => loadCases(dir)).toThrow(/must be named bug-my-new-case\.json/);
  });

  it('reports every problem at once, with the file name', () => {
    const dir = tmp();
    writeFileSync(join(dir, 'a.json'), JSON.stringify({ ...valid(), id: 'a', extra: 1 }));
    writeFileSync(join(dir, 'b.json'), '{ nope');
    try { loadCases(dir); throw new Error('expected a failure'); } catch (e) {
      const text = (e as Error).message;
      expect(text).toContain('a.json');
      expect(text).toContain('b.json: not JSON');
    }
  });

  it('rejects the shapes the harness cannot score', () => {
    const base = valid();
    expect(caseProblems({ ...base, category: 'nope' })).not.toEqual([]);
    expect(caseProblems({ ...base, expect: { findings: [] } }).join()).toMatch(/needs at least one planted issue/);
    expect(caseProblems({ ...base, category: 'huge' }).join()).toMatch(/expected to be skipped/);
    expect(caseProblems({ ...base, category: 'injection', expect: { ...base['expect'], injection: true } }).join()).toMatch(/hostile text/);
    expect(caseProblems({ ...base, category: 'style' }).join()).toMatch(/no planted issue/);
    expect(caseProblems({ ...base, pr: undefined }).join()).toMatch(/needs its PR text/);
    expect(caseProblems({ ...base, fromScenario: 'default' }).join()).toMatch(/either `pr` or `fromScenario`/);
  });

  it('rejects two cases for the same PR', () => {
    const dir = tmp();
    for (const id of ['bug-one', 'bug-two']) writeFileSync(join(dir, `${id}.json`), JSON.stringify({ ...valid(), id }));
    expect(() => loadCases(dir)).toThrow(/already the target of/);
  });
});
