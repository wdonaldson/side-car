/* eslint-disable @typescript-eslint/no-explicit-any */
import { ScenarioError as AdoScenarioError, parseAdoScenario } from '@prdash/mock-ado';
import { parseScenario } from '@prdash/mock-github';
import { describe, expect, it } from 'vitest';
import { ENGINE_FAILURES, ScenarioError, parseEngineScenario, targetKey, targetLine } from '../src/index.js';
import { defaultScenarioJson } from './helpers.js';

function problems(mutate: (s: any) => void): string {
  const s = defaultScenarioJson();
  mutate(s);
  try {
    parseEngineScenario(s);
  } catch (e) {
    expect(e).toBeInstanceOf(ScenarioError);
    return (e as ScenarioError).problems.join('\n');
  }
  return '';
}

describe('the engine section of the shared scenario file', () => {
  it('accepts the default scenario and keys scripts by repo and PR', () => {
    const s = parseEngineScenario(defaultScenarioJson());
    expect(s.model).toBe('mock-model');
    expect(s.scripts.length).toBeGreaterThanOrEqual(8);
    expect(new Set(s.scripts.map((x) => targetKey(x.repo, x.number))).size).toBe(s.scripts.length);
  });

  it('covers every kind of failure at least once, plus an injection fixture', () => {
    const s = parseEngineScenario(defaultScenarioJson());
    const seen = new Set(s.scripts.map((x) => x.failure).filter(Boolean));
    for (const f of ['timeout', 'usage-limit', 'malformed', 'refusal']) expect(seen).toContain(f);
    expect(ENGINE_FAILURES).toEqual(expect.arrayContaining(['timeout', 'usage-limit', 'malformed', 'refusal', 'error', 'transient-error', 'silence']));
    expect(s.scripts.some((x) => (x.denied ?? []).length > 0)).toBe(true);
  });

  it('lives in the same file the GitHub and Azure DevOps mocks read, and both still accept it', () => {
    const json = defaultScenarioJson();
    expect(json.engine).toBeDefined();
    expect(() => parseScenario(json)).not.toThrow();
    expect(() => parseAdoScenario(json)).not.toThrow();
    expect(AdoScenarioError).toBeDefined();
  });

  it('only scripts pull requests that exist in the GitHub or Azure DevOps scenario', () => {
    const json = defaultScenarioJson();
    const known = new Set<string>();
    for (const r of parseScenario(json).repos) for (const p of r.prs ?? []) known.add(targetKey(`${r.org}/${r.name}`, p.number));
    const ado = parseAdoScenario(json).ado;
    for (const proj of ado.projects) for (const r of proj.repos) for (const p of r.prs ?? []) known.add(targetKey(`${ado.org}/${proj.name}/${r.name}`, p.id));
    for (const x of parseEngineScenario(json).scripts) {
      if (x.repo.startsWith('contoso/kit')) continue;
      expect(known, targetKey(x.repo, x.number)).toContain(targetKey(x.repo, x.number));
    }
  });

  it('formats the target line the runner puts in the prompt', () => {
    expect(targetLine('contoso/web-app', 101)).toBe('Pull request: contoso/web-app#101');
  });

  it('rejects a missing section', () => {
    expect(problems((s) => { delete s.engine; })).toMatch(/engine/);
  });

  it('rejects unknown fields, so a typo is loud', () => {
    expect(problems((s) => { s.engine.scripts[0].fidings = []; })).toMatch(/fidings|additional/i);
    expect(problems((s) => { s.engine.modle = 'x'; })).toMatch(/modle|additional/i);
  });

  it('rejects a finding that carries anything but the finding fields (a script cannot widen anything)', () => {
    expect(problems((s) => { s.engine.scripts[0].findings = [{ path: 'a', line: 1, severity: 'info', title: 't', body: 'b', action: 'post' }]; })).toMatch(/action|additional/i);
    expect(problems((s) => { s.engine.scripts[0].findings = [{ path: 'a', line: 1, severity: 'info', title: 't', body: 'b', tools: ['Bash'] }]; })).toMatch(/tools|additional/i);
  });

  it('rejects bad values and reports every problem at once', () => {
    const text = problems((s) => {
      s.engine.scripts[0].findings = [{ path: 'a', line: 0, severity: 'catastrophic', title: 't', body: 'b' }];
      s.engine.scripts[1].failure = 'meltdown';
      s.engine.scripts[2].turns = 0;
    });
    expect(text).toMatch(/line/);
    expect(text).toMatch(/severity/);
    expect(text).toMatch(/failure/);
    expect(text).toMatch(/turns/);
  });

  it('rejects two scripts for the same pull request', () => {
    expect(problems((s) => { s.engine.scripts.push({ ...s.engine.scripts[0] }); })).toMatch(/duplicate/i);
  });

  it('rejects a bad usage-limit reset and a missing model rate', () => {
    expect(problems((s) => { s.engine.scripts[0].resetsInMs = -5; })).toMatch(/resetsInMs/);
    expect(problems((s) => { s.engine.rates.inMicrosPerMTok = -1; })).toMatch(/inMicrosPerMTok/);
  });
});
