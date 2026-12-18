/**
 * check:ac, the AC traceability report (ADR-0018, AC-F00-8.3). Lists every AC of every pulled spec
 * (specs/<feature>/spec.md) with the proofs found for it:
 *   - `e2e`: a Playwright test under e2e/ tagged `@AC-Fnn-x.y`;
 *   - `unit`: any other test file tagged `@AC-Fnn-x.y`;
 *   - `integration`, `unit` or `check`: declared in specs/<feature>/ac-proof.json, with a test file that carries
 *     the tag, or an npm script that `npm run ci` runs.
 * ACs with no proof are reported, not failed (for now). It fails on a tag or declaration that names an AC no spec
 * defines, and on a declaration that points at nothing.
 *
 *   tsx scripts/check-ac.ts [--verbose] [--md <file>]
 */
import { readdirSync, readFileSync, writeFileSync, mkdirSync, existsSync } from 'node:fs';
import { dirname } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { expandScript } from './lib/npm-scripts.js';

export type ProofKind = 'e2e' | 'unit' | 'integration' | 'check';

export interface SpecAc {
  id: string;
  spec: string;
  ticked: boolean;
}

export interface DeclaredProof {
  id: string;
  kind: 'unit' | 'integration' | 'check';
  ref: string;
  file: string;
}

export interface Proof {
  kind: ProofKind;
  ref: string;
}

/** An AC that a later milestone builds, named in `ac-proof.json` so its lack of a proof is a plan and not a gap. */
export interface DeferredAc {
  id: string;
  reason: string;
  file: string;
}

/** A success measure (`SC-...`) and the non-Playwright proof it stands on: a test file or an npm script that must exist. */
export interface DeclaredMeasure {
  id: string;
  /** `e2e` names the Playwright spec that checks the measure (an `SC-` id is not an AC tag, so the spec is declared here). */
  kind: 'unit' | 'integration' | 'check' | 'e2e';
  ref: string;
  file: string;
}

export interface AcRow {
  id: string;
  spec: string;
  ticked: boolean;
  proofs: Proof[];
  status: 'has-proof' | 'unproven' | 'deferred';
  /** Why it has no proof yet, for a deferred AC. */
  deferredBecause?: string;
}

export interface Report {
  rows: AcRow[];
  problems: string[];
}

const AC = String.raw`AC-F\d{2}-\d+\.\d+`;

export function parseSpecAcs(markdown: string, spec: string): SpecAc[] {
  const seen = new Map<string, SpecAc>();
  const definition = new RegExp(String.raw`^\s*[-*]\s*(?:\[([ xX])\]\s*)?\*\*(${AC})\*\*`);
  for (const line of markdown.split('\n')) {
    const m = definition.exec(line);
    if (m?.[2] !== undefined && !seen.has(m[2])) seen.set(m[2], { id: m[2], spec, ticked: m[1] === 'x' || m[1] === 'X' });
  }
  return [...seen.values()];
}

/** The AC ids tagged `@AC-Fnn-x.y` in a file, once each. */
export function findTags(text: string): string[] {
  return [...new Set([...text.matchAll(new RegExp(`@(${AC})`, 'g'))].map((m) => m[1] as string))];
}

export function parseProofDeclarations(json: string, file: string): { proofs: DeclaredProof[]; deferred: DeferredAc[]; measures: DeclaredMeasure[]; problems: string[] } {
  const proofs: DeclaredProof[] = [];
  const deferred: DeferredAc[] = [];
  const measures: DeclaredMeasure[] = [];
  const problems: string[] = [];
  let data: unknown;
  try {
    data = JSON.parse(json);
  } catch {
    return { proofs, deferred, measures, problems: [`${file} is not valid JSON. Fix: correct the syntax.`] };
  }
  const table = (data as { proofs?: Record<string, unknown> } | null)?.proofs;
  if (table === undefined || typeof table !== 'object') return { proofs, deferred, measures, problems: [`${file}: missing "proofs" object. Fix: add {"version": 1, "proofs": {"AC-Fnn-x.y": [{"kind": "check", "ref": "check:x"}]}}.`] };
  for (const [id, list] of Object.entries(table)) {
    if (!Array.isArray(list)) {
      problems.push(`${file}: ${id} must be a list of {kind, ref}.`);
      continue;
    }
    for (const entry of list as { kind?: unknown; ref?: unknown }[]) {
      if (entry.kind !== 'unit' && entry.kind !== 'integration' && entry.kind !== 'check') {
        problems.push(`${file}: ${id}: kind "${String(entry.kind)}" is not unit, integration or check (an e2e proof is a tagged Playwright test, not a declaration).`);
      } else if (typeof entry.ref !== 'string' || entry.ref === '') {
        problems.push(`${file}: ${id}: a ${entry.kind} proof has no ref (a test file path, or an npm script name for check).`);
      } else proofs.push({ id, kind: entry.kind, ref: entry.ref, file });
    }
  }
  // `deferred`: { "AC-Fnn-x.y": "why, and which milestone" }, an AC that no proof can exist for yet.
  const later = (data as { deferred?: unknown } | null)?.deferred;
  if (later !== undefined) {
    if (later === null || typeof later !== 'object' || Array.isArray(later)) problems.push(`${file}: "deferred" must be an object of AC id to reason.`);
    else {
      for (const [id, reason] of Object.entries(later)) {
        if (typeof reason !== 'string' || reason === '') problems.push(`${file}: deferred ${id} needs a reason (which milestone builds it).`);
        else deferred.push({ id, reason, file });
      }
    }
  }
  // `measures`: { "SC-001": [{ kind, ref }] }, the success measures with the proof that is not a Playwright test.
  const measured = (data as { measures?: Record<string, unknown> } | null)?.measures;
  if (measured !== undefined) {
    for (const [id, list] of Object.entries(measured)) {
      if (!Array.isArray(list)) {
        problems.push(`${file}: measure ${id} must be a list of {kind, ref}.`);
        continue;
      }
      for (const entry of list as { kind?: unknown; ref?: unknown }[]) {
        if (entry.kind !== 'unit' && entry.kind !== 'integration' && entry.kind !== 'check' && entry.kind !== 'e2e') problems.push(`${file}: measure ${id}: kind "${String(entry.kind)}" is not unit, integration, check or e2e.`);
        else if (typeof entry.ref !== 'string' || entry.ref === '') problems.push(`${file}: measure ${id}: a ${entry.kind} proof has no ref.`);
        else measures.push({ id, kind: entry.kind, ref: entry.ref, file });
      }
    }
  }
  return { proofs, deferred, measures, problems };
}

export function checkAc(input: {
  acs: SpecAc[];
  tags: { id: string; file: string }[];
  declared: DeclaredProof[];
  deferred?: DeferredAc[];
  measures?: DeclaredMeasure[];
  scripts: Record<string, string>;
  /** File contents by repository-relative path, or undefined when it does not exist. */
  read: (path: string) => string | undefined;
}): Report {
  const problems: string[] = [];
  const known = new Set(input.acs.map((a) => a.id));
  // A feature is pulled through spec-kit when specs/<0nn>-*/spec.md exists: F01 is specs/001-*, F18 is specs/018-*.
  const pulled = new Set(input.acs.map((a) => /specs\/\d(\d{2})-/.exec(a.spec)?.[1]).filter((n): n is string => n !== undefined).map((n) => `F${n}`));
  /** Why an AC id has no spec: its whole feature was never pulled (build it through spec-kit first), or the id is wrong. */
  const unknownAc = (id: string): string => {
    const feature = /^AC-(F\d{2})-/.exec(id)?.[1];
    return feature !== undefined && !pulled.has(feature)
      ? `names feature ${feature}, which is not pulled through spec-kit (there is no specs/0${feature.slice(1)}-*/spec.md). Fix: run /speckit-github-pull ${feature} and build from its tasks, then tag the tests`
      : 'names an AC that no pulled spec defines. Fix: correct the tag, or pull the spec that defines it (specs/<feature>/spec.md)';
  };
  const proofs = new Map<string, Proof[]>();
  const add = (id: string, proof: Proof): void => {
    const list = proofs.get(id) ?? [];
    if (!list.some((p) => p.kind === proof.kind && p.ref === proof.ref)) list.push(proof);
    proofs.set(id, list);
  };

  for (const t of input.tags) {
    if (!known.has(t.id)) {
      problems.push(`${t.file}: tag @${t.id} ${unknownAc(t.id)}.`);
    } else add(t.id, { kind: t.file.startsWith('e2e/') ? 'e2e' : 'unit', ref: t.file });
  }

  for (const d of input.declared) {
    if (!known.has(d.id)) {
      const feature = /^AC-(F\d{2})-/.exec(d.id)?.[1] ?? '';
      const why = pulled.has(feature) ? 'no pulled spec defines it' : `its feature ${feature} is not pulled through spec-kit (run /speckit-github-pull ${feature})`;
      problems.push(`${d.file}: ${d.id} is declared but ${why}. Fix: correct the id, or remove the entry.`);
      continue;
    }
    if (d.kind === 'check') {
      if (input.scripts[d.ref] === undefined) {
        problems.push(`${d.file}: ${d.id}: check proof "${d.ref}" is not a script in package.json. Fix: add the script, or correct the ref.`);
      } else if (!new RegExp(`npm run ${d.ref.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}(?:\\s|$)`).test(expandScript(input.scripts, 'ci'))) {
        problems.push(`${d.file}: ${d.id}: check proof "${d.ref}" is not run by the ci script. Fix: add \`npm run ${d.ref}\` to ci.`);
      } else add(d.id, { kind: 'check', ref: d.ref });
      continue;
    }
    const text = input.read(d.ref);
    if (text === undefined) {
      problems.push(`${d.file}: ${d.id}: ${d.kind} proof "${d.ref}" does not exist. Fix: correct the path.`);
    } else if (!findTags(text).includes(d.id)) {
      problems.push(`${d.file}: ${d.id}: ${d.kind} proof "${d.ref}" does not carry the tag @${d.id}. Fix: tag the test.`);
    } else add(d.id, { kind: d.kind, ref: d.ref });
  }

  const later = new Map<string, string>();
  for (const d of input.deferred ?? []) {
    if (!known.has(d.id)) problems.push(`${d.file}: ${d.id} is deferred but ${unknownAc(d.id)}. Fix: correct the id, or remove the entry.`);
    else later.set(d.id, d.reason);
  }
  // A measure's proof is not an AC proof: it only has to exist (a test file, or a script that ci runs).
  for (const m of input.measures ?? []) {
    if (m.kind === 'check') {
      if (input.scripts[m.ref] === undefined) problems.push(`${m.file}: measure ${m.id}: check proof "${m.ref}" is not a script in package.json. Fix: add the script, or correct the ref.`);
    } else if (input.read(m.ref) === undefined) problems.push(`${m.file}: measure ${m.id}: ${m.kind} proof "${m.ref}" does not exist. Fix: correct the path.`);
    else if (m.kind === 'e2e' && !m.ref.startsWith('e2e/')) problems.push(`${m.file}: measure ${m.id}: e2e proof "${m.ref}" is not under e2e/. Fix: name the Playwright spec.`);
  }

  const rows = input.acs.map<AcRow>((a) => {
    const list = proofs.get(a.id) ?? [];
    const why = later.get(a.id);
    if (list.length === 0 && why !== undefined) return { ...a, proofs: list, status: 'deferred', deferredBecause: why };
    return { ...a, proofs: list, status: list.length > 0 ? 'has-proof' : 'unproven' };
  });
  return { rows, problems };
}

export function formatReport(rows: AcRow[], opts: { verbose: boolean }): string {
  const specs = new Set(rows.map((r) => r.spec));
  const count = (kind: ProofKind): number => rows.filter((r) => r.proofs.some((p) => p.kind === kind)).length;
  const proven = rows.filter((r) => r.status === 'has-proof');
  const unproven = rows.filter((r) => r.status === 'unproven');
  const deferred = rows.filter((r) => r.status === 'deferred');
  const lines = [
    `${rows.length} ACs in ${specs.size} spec${specs.size === 1 ? '' : 's'}: ${proven.length} with a proof (e2e ${count('e2e')}, unit ${count('unit')}, integration ${count('integration')}, check ${count('check')}), ${unproven.length} unproven${deferred.length > 0 ? `, ${deferred.length} deferred to a later milestone` : ''}`,
    '(static report: a proof exists; whether it passes is the test run\'s job)',
  ];
  if (opts.verbose) {
    for (const r of rows) {
      const proof = r.status === 'deferred' ? (r.deferredBecause ?? '') : r.proofs.map((p) => `${p.kind} ${p.ref}`).join('; ');
      lines.push(`  ${r.id.padEnd(12)} ${r.status.padEnd(10)} ${proof}`);
    }
  } else {
    if (unproven.length > 0) lines.push(`unproven: ${unproven.map((r) => r.id).join(', ')}`);
    if (deferred.length > 0) lines.push(`deferred: ${deferred.map((r) => r.id).join(', ')}`);
  }
  const ticked = unproven.filter((r) => r.ticked);
  if (ticked.length > 0) lines.push(`ticked without a proof: ${ticked.map((r) => r.id).join(', ')}`);
  return lines.join('\n');
}

export function markdownReport(rows: AcRow[]): string {
  const out = ['# AC traceability', '', formatReport(rows, { verbose: false }).split('\n')[0] ?? '', '', '| AC | Spec | Status | Proofs |', '|---|---|---|---|'];
  for (const r of rows) out.push(`| ${r.id} | ${r.spec} | ${r.status} | ${r.proofs.map((p) => `${p.kind}: \`${p.ref}\``).join('<br>') || (r.deferredBecause === undefined ? 'none' : `deferred: ${r.deferredBecause}`)} |`);
  return `${out.join('\n')}\n`;
}

// ---------------------------------------------------------------------------------------------------------------

const SKIP = new Set(['node_modules', 'dist', '.git', '.claude', '.specify', 'specs', 'docs', 'reports', 'playwright-report', 'test-results', 'coverage']);

function walkTests(root: string, dir = ''): string[] {
  const out: string[] = [];
  for (const e of readdirSync(`${root}${dir}`, { withFileTypes: true })) {
    if (e.isDirectory()) {
      if (!SKIP.has(e.name)) out.push(...walkTests(root, `${dir}${e.name}/`));
    } else if (/\.(test|spec)\.tsx?$/.test(e.name)) out.push(`${dir}${e.name}`);
  }
  return out;
}

export function repoAc(root = fileURLToPath(new URL('..', import.meta.url))): Report {
  const read = (path: string): string | undefined => (existsSync(`${root}${path}`) ? readFileSync(`${root}${path}`, 'utf8') : undefined);
  const acs: SpecAc[] = [];
  const declared: DeclaredProof[] = [];
  const deferred: DeferredAc[] = [];
  const measures: DeclaredMeasure[] = [];
  const problems: string[] = [];
  for (const feature of readdirSync(`${root}specs`, { withFileTypes: true }).filter((e) => e.isDirectory())) {
    const spec = read(`specs/${feature.name}/spec.md`);
    if (spec !== undefined) acs.push(...parseSpecAcs(spec, `specs/${feature.name}/spec.md`));
    const proof = read(`specs/${feature.name}/ac-proof.json`);
    if (proof !== undefined) {
      const parsed = parseProofDeclarations(proof, `specs/${feature.name}/ac-proof.json`);
      declared.push(...parsed.proofs);
      deferred.push(...parsed.deferred);
      measures.push(...parsed.measures);
      problems.push(...parsed.problems);
    }
  }
  const tags = walkTests(root).flatMap((file) => findTags(read(file) ?? '').map((id) => ({ id, file })));
  const scripts = (JSON.parse(read('package.json') ?? '{}') as { scripts?: Record<string, string> }).scripts ?? {};
  const report = checkAc({ acs, tags, declared, deferred, measures, scripts, read });
  return { rows: report.rows, problems: [...problems, ...report.problems] };
}

function main(args: string[]): number {
  const report = repoAc();
  process.stdout.write(`${formatReport(report.rows, { verbose: args.includes('--verbose') })}\n`);
  const md = args.indexOf('--md');
  const mdPath = md >= 0 ? args[md + 1] : undefined;
  if (mdPath !== undefined) {
    mkdirSync(dirname(mdPath), { recursive: true });
    writeFileSync(mdPath, markdownReport(report.rows));
  }
  if (report.problems.length > 0) {
    process.stderr.write(`check:ac failed with ${report.problems.length} problem${report.problems.length === 1 ? '' : 's'}:\n${report.problems.map((p) => `  - ${p}`).join('\n')}\n`);
    return 1;
  }
  return 0;
}

if (process.argv[1] !== undefined && import.meta.url === pathToFileURL(process.argv[1]).href) process.exitCode = main(process.argv.slice(2));
