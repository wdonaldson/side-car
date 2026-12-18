import type { Migration } from '@prdash/contracts';

/**
 * `cost_ledger` (agent-runner, ADR-0015; data-model.md): append-only. The data-model columns, plus `pr_key`, `trigger`,
 * `note` and `resets_at` from the ledger domain (PO decision on #179). `scope_path` is the run's scope keys joined with
 * ' > ' (global first), so a prefix query answers spend per source, project or repo. `cost_basis` and `engine_id` are
 * nullable until the runner passes them at settlement.
 */
export const AGENT_RUNNER_V2 = `
CREATE TABLE cost_ledger (
  id TEXT PRIMARY KEY, owner_id TEXT NOT NULL, run_id TEXT NOT NULL,
  kind TEXT NOT NULL CHECK (kind IN ('reserve','settle','release','adjust')),
  micros INTEGER NOT NULL,
  tokens_in INTEGER, tokens_out INTEGER, tokens_cache_r INTEGER, tokens_cache_w INTEGER, wall_ms INTEGER,
  cost_basis TEXT, billing_src TEXT NOT NULL,
  engine_id TEXT, model TEXT, rule_ids TEXT,
  scope_path TEXT NOT NULL, local_day TEXT NOT NULL, created_at INTEGER NOT NULL,
  pr_key TEXT NOT NULL,
  "trigger" TEXT NOT NULL CHECK ("trigger" IN ('unattended','manual')),
  note TEXT CHECK (note IS NULL OR note IN ('lost','plan-limit')),
  resets_at INTEGER
);
CREATE INDEX cost_ledger_day_scope ON cost_ledger(local_day, scope_path);
CREATE INDEX cost_ledger_run ON cost_ledger(run_id);
`;

/** Migration 2, of the agent-runner section (ADR-0010, ADR-0025: one file per migration; `index.ts` is generated from this folder). */
export const migration: Migration = { version: 2, section: 'agent-runner', up: AGENT_RUNNER_V2 };
