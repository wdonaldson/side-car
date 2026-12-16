// Review engine extension point. Section: agent-runner. See ADR-0015 (cost), ADR-0016 (sandbox).
// The runner owns the guarantees (cwd, env allowlist, clone snapshot, canary gate), not the engine.

import type { Extension } from './extension.js';

export const REVIEW_ENGINE_CONTRACT_VERSION = '1.0.0';

export type AbsPath = string & { readonly __brand: 'abs-path' };
export type BillingSource = 'subscription' | 'api-key' | 'azure' | 'local-compute' | 'ci' | 'unknown';
export type CostBasis = 'engine-estimate' | 'computed-list-price' | 'user-rate' | 'none';

export interface EngineDescriptor {
  displayName: string;
  meters: { tokens: boolean; dollars: boolean; turns: boolean };
  sandbox: { readOnlyTools: boolean; ignoresRepoConfig: boolean; toolNetwork: 'none' | 'unknown' };
  readsWorkspace: boolean;                              // false for HTTP engines: diff only
}

export interface ReviewInput {
  jobId: string;
  worktree: AbsPath | null;                             // null = diff-only review
  contextDir: AbsPath;                                  // precomputed diff, log, file list (no Bash needed)
  model: string;
  prompt: { text: string; hash: string };               // PR text fenced as untrusted
  findingsSchema: object;
  env: Readonly<Record<string, string>>;                // built by the runner from an allowlist + chosen credential
}

export interface RunLimits { maxTurns: number; maxMicros: number | null; wallMs: number; silenceMs: number }

export interface CostEstimate {
  p50Micros: number | null; p90Micros: number | null; turnsP90: number; wallMsP90: number;
  basis: 'heuristic' | 'calibrated' | 'neighbours'; sampleSize: number; billing: BillingSource;
}

export interface Usage {
  byModel: Record<string, { in: number; out: number; cacheRead: number; cacheWrite: number; micros: number | null }>;
  turns: number; wallMs: number; apiMs: number | null;
  costMicros: number | null; costBasis: CostBasis; billing: BillingSource;
  /** A subscription's usage limit was hit (ADR-0015). `resetsAt` is epoch milliseconds; null when the engine cannot tell. */
  planLimitHit?: { resetsAt: number | null };
}

export type RunEvent =
  | { t: 'tool'; name: string; target?: string }
  | { t: 'turn'; n: number }
  | { t: 'denied'; tool: string; input: string }       // surfaced as likely injection
  | { t: 'progress'; usage: Partial<Usage> };

export type RunOutcome =
  | { kind: 'ok'; findings: unknown; usage: Usage; raw: string }
  /** The text was not a findings document: malformed JSON, schema failure or a refusal (the refusal text goes in `raw`). */
  | { kind: 'invalid-output'; usage: Usage; raw: string }
  | { kind: 'limit'; which: 'turns' | 'budget' | 'wall' | 'silence'; usage: Usage | null }
  /** The plan's usage limit: the queue pauses until `resetsAt` (epoch milliseconds, null when unknown). */
  | { kind: 'plan-limit'; resetsAt: number | null; usage: Usage | null }
  | { kind: 'error'; transient: boolean; message: string; usage: Usage | null };

export interface RunHistory { recent(repo: string, model: string, limit: number): Promise<readonly Usage[]> }
export interface CanaryReport { passed: boolean; checks: readonly { name: string; passed: boolean; detail: string }[] }

export interface ReviewEngine extends Extension {
  readonly contract: 'review-engine';
  describe(): EngineDescriptor;
  probe(): Promise<{ installed: boolean; version?: string; billing: BillingSource; flagsOk: boolean; detail: string }>;
  estimate(input: ReviewInput, history: RunHistory): Promise<CostEstimate>;
  run(input: ReviewInput, limits: RunLimits, emit: (e: RunEvent) => void, signal: AbortSignal): Promise<RunOutcome>;
  canary(fixtureRepo: AbsPath): Promise<CanaryReport>;
}

/** The only writer to cost_ledger. Reservations run in BEGIN IMMEDIATE against every cap on the scope path. */
export interface CostMeter {
  reserve(runId: string, scopePath: string, estimate: CostEstimate):
    Promise<{ ok: true } | { ok: false; reason: string; notBefore: number | null }>;
  settle(runId: string, usage: Usage): Promise<void>;
  release(runId: string): Promise<void>;
}
