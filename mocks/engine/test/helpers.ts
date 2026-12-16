import { readFileSync } from 'node:fs';
import type { AbsPath, ReviewInput, RunEvent, RunHistory, RunLimits, RunOutcome } from '@prdash/contracts';
import { targetLine } from '../src/index.js';

export const defaultScenarioJson = (): any => // eslint-disable-line @typescript-eslint/no-explicit-any
  JSON.parse(readFileSync(new URL('../../scenarios/default.json', import.meta.url), 'utf8'));

export const LIMITS: RunLimits = { maxTurns: 50, maxMicros: null, wallMs: 600_000, silenceMs: 120_000 };
export const NO_HISTORY: RunHistory = { recent: () => Promise.resolve([]) };

/** A review input whose prompt names the pull request, the way the runner's prompt builder will. */
export function inputFor(repo: string, number: number, promptText = 'Review this change.'): ReviewInput {
  return {
    jobId: 'job-1',
    worktree: null,
    contextDir: '/ctx' as AbsPath,
    model: 'mock-model',
    prompt: { text: `${targetLine(repo, number)}\n${promptText}`, hash: 'h' },
    findingsSchema: { type: 'object' },
    env: { SOME_CREDENTIAL: 'canary-env-do-not-use-0000' },
  };
}

export async function runIt(
  engine: { run: (i: ReviewInput, l: RunLimits, e: (ev: RunEvent) => void, s: AbortSignal) => Promise<RunOutcome> },
  input: ReviewInput,
  limits: Partial<RunLimits> = {},
): Promise<{ outcome: RunOutcome; events: RunEvent[] }> {
  const events: RunEvent[] = [];
  const outcome = await engine.run(input, { ...LIMITS, ...limits }, (e) => events.push(e), new AbortController().signal);
  return { outcome, events };
}
