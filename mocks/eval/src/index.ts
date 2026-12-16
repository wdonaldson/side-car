/** @prdash/mock-eval: the AI review evaluation harness (#146): a labelled set, scoring, a scorecard and a regression gate. */
export { CASE_DIR, CATEGORIES, CaseSchema, caseProblems, caseSchemaJson, isHostile, loadCases, resolveCase } from './case.js';
export type { Category, EvalCase, ResolvedCase, Severity } from './case.js';
export { BUILTIN_PROMPT_VERSION, buildPrompt, builtinPrompt, promptFromFile } from './prompt.js';
export type { PromptTemplate } from './prompt.js';
export { BASELINE_SCHEMA, DEFAULT_MARGIN, SCORECARD_SCHEMA, checkAgainstBaseline, markdown, scorecard, toBaseline } from './report.js';
export type { Baseline, BaselineRun, CheckResult, Scorecard } from './report.js';
export { READ_ONLY_TOOLS, runEval, scoreCase } from './run.js';
export type { RunOptions, RunReport } from './run.js';
export { findingsShape, matchFindings, summarise } from './score.js';
export type { CaseResult, Check, FindingOut, Matching, Totals } from './score.js';
export { SIZE_LIMIT, skipReason } from './size.js';
export type { SizeLimit } from './size.js';
export { BASELINE_FILE, main } from './cli.js';
export type { Io } from './cli.js';
