/**
 * check:sections. Validates sections.json (the machine copy of the section table, ADR-0007) three ways:
 *   1. against scripts/schema/sections.schema.json;
 *   2. as a graph: every dependsOn exists, tiers point down, web sections see only shared, nothing depends on
 *      `service`, no cycles, no duplicate ids, paths, namespaces or unit projects;
 *   3. against the Sections table, one file per section in docs/architecture/sections/ (ADR-0025): same sections, tiers, dependencies, epics,
 *      namespaces and proof suites. The table wins; a difference is fixed in sections.json, or in the table
 *      together with an ADR-0007 update.
 * Every problem names the section and ends with the fix.
 */
import { readdirSync, readFileSync } from 'node:fs';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { validateSchema, type Schema } from './lib/json-schema.js';

export type Tier = number | 'web';

export interface Section {
  id: string;
  tier: Tier;
  paths: string[];
  dependsOn: string[];
  epics: string[];
  namespace: string;
  suites: { unit: string; proof: { kind: 'e2e' | 'integration'; path: string } };
}

export interface Manifest {
  version: 1;
  sections: Section[];
}

export type ArchProof = { kind: 'e2e'; path: string } | { kind: 'integration' } | { kind: 'unknown'; text: string };

export interface ArchRow {
  tier: Tier;
  id: string;
  /** Section and package ids from "May depend on"; `*` means every numbered-tier section ("composition"). */
  dependsOn: string[];
  epics: string[];
  proof: ArchProof;
  /** The log namespace column, `prdash:<section>`. */
  namespace: string;
  /** Required columns whose cell is empty in this row. */
  empty: string[];
}

/** The columns AC-F00-8.1 requires of every section row. */
export const REQUIRED_COLUMNS = [
  'Tier',
  'Section',
  'Responsibility',
  'Owns (data)',
  'Epics',
  'May depend on',
  'Test-first scope',
  'Proof suite',
  'Log namespace',
] as const;

/** Packages every section may import (ADR-0007 rule 1); web sections may import only `shared`. */
const PACKAGES = new Set(['core', 'contracts', 'shared']);
/** One file per section, each holding that section's row of the Sections table (ADR-0025). */
const ARCHITECTURE_DIR = 'docs/architecture/sections';
const ARCHITECTURE_DOC = `${ARCHITECTURE_DIR}/`;
const MANIFEST = 'sections.json';

const isWeb = (s: Section): boolean => s.tier === 'web';
/** Web sections a section's own web folder may import (ADR-0023): the interface primitives. A section may list one only if it has a web folder; `server/` never imports `web/` (gen-depcruise). */
const WEB_LIBRARIES: ReadonlySet<string> = new Set(['ui']);

// ---------------------------------------------------------------------------------------------------------------
// The Sections table: one file per section in docs/architecture/sections/, each with the header and its own row

const splitRow = (line: string): string[] =>
  line
    .trim()
    .replace(/^\|/, '')
    .replace(/\|$/, '')
    .split('|')
    .map((cell) => cell.trim());

const strip = (text: string): string => text.replace(/`/g, '').trim();

function parseDependsOn(cell: string): string[] {
  if (/^every section/i.test(strip(cell))) return ['*'];
  return cell
    .replace(/\([^)]*\)/g, '')
    .split(',')
    .map(strip)
    .filter((id) => id.length > 0);
}

function parseProof(cell: string): ArchProof {
  const e2e = /`(e2e\/[^`]+)`/.exec(cell);
  if (e2e?.[1] !== undefined) return { kind: 'e2e', path: e2e[1] };
  if (/^integration/i.test(strip(cell))) return { kind: 'integration' };
  return { kind: 'unknown', text: strip(cell) };
}

/**
 * The Sections table as one markdown table, from the per-section files: the header and separator of the first file, then the row of
 * each file (the table lines that are neither). Printed by `npm run docs:sections`, and what the checks below read.
 */
export function combineSectionFiles(files: Readonly<Record<string, string>>): string {
  const names = Object.keys(files).sort();
  const tableLines = (text: string): string[] => text.split('\n').filter((l) => l.trimStart().startsWith('|'));
  const first = tableLines(files[names[0] ?? ''] ?? '');
  const rows = names.flatMap((n) => tableLines(files[n] ?? '').filter((l) => !first.slice(0, 2).includes(l)));
  return ['## Sections', '', ...first.slice(0, 2), ...rows, ''].join('\n');
}

/** Reads the table under `## Sections`. Columns are found by header name, so adding a column does not break it. */
export function parseArchitectureTable(markdown: string): ArchRow[] {
  const lines = markdown.split('\n');
  const start = lines.findIndex((line) => /^##\s+Sections\s*$/.test(line));
  if (start < 0) throw new Error(`${ARCHITECTURE_DOC} has no "## Sections" heading, so the Sections table cannot be read.`);
  const rows: ArchRow[] = [];
  let columns: string[] | undefined;
  for (const line of lines.slice(start + 1)) {
    if (/^##\s/.test(line)) break;
    if (!line.trimStart().startsWith('|')) {
      if (columns !== undefined && rows.length > 0) break;
      continue;
    }
    const cells = splitRow(line);
    if (columns === undefined) {
      if (cells.includes('Tier') && cells.includes('Section')) {
        for (const name of REQUIRED_COLUMNS) {
          if (!cells.includes(name)) {
            throw new Error(`The Sections table in ${ARCHITECTURE_DOC} has no "${name}" column (AC-F00-8.1 needs ${REQUIRED_COLUMNS.map((c) => `"${c}"`).join(', ')}).`);
          }
        }
        columns = cells;
      }
      continue;
    }
    if (cells.every((cell) => /^:?-+:?$/.test(cell))) continue;
    const at = (name: string): string => cells[columns?.indexOf(name) ?? -1] ?? '';
    const tier = strip(at('Tier'));
    rows.push({
      tier: /^\d+$/.test(tier) ? Number(tier) : (tier as Tier),
      id: strip(at('Section')),
      dependsOn: parseDependsOn(at('May depend on')),
      epics: [...new Set(at('Epics').match(/F\d{2}/g) ?? [])].sort(),
      proof: parseProof(at('Proof suite')),
      namespace: strip(at('Log namespace')),
      empty: REQUIRED_COLUMNS.filter((name) => strip(at(name)) === ''),
    });
  }
  if (rows.length === 0) throw new Error(`The Sections table in ${ARCHITECTURE_DOC} has no rows.`);
  return rows;
}

// ---------------------------------------------------------------------------------------------------------------
// Schema

export function checkSchema(manifest: unknown, schema: Schema): string[] {
  const sections = (manifest as { sections?: unknown } | null)?.sections;
  return validateSchema(schema, manifest).map((error) => {
    const at = error.indexOf(': ');
    const path = error.slice(0, at);
    const message = error.slice(at + 2);
    const where = /^\$\.sections\[(\d+)\](.*)$/.exec(path);
    const fix = `Fix: edit ${MANIFEST} to match scripts/schema/sections.schema.json.`;
    if (where?.[1] === undefined) return `${MANIFEST}: ${path === '$' ? '' : `${path.slice(2)}: `}${message}. ${fix}`;
    const index = Number(where[1]);
    const id = (Array.isArray(sections) ? (sections[index] as { id?: unknown } | undefined)?.id : undefined) ?? '?';
    const field = (where[2] ?? '').replace(/^\./, '');
    return `${MANIFEST}: sections[${index}] (${JSON.stringify(id)})${field === '' ? '' : ` ${field}`}: ${message}. ${fix}`;
  });
}

// ---------------------------------------------------------------------------------------------------------------
// Graph

export function checkGraph(manifest: Manifest): string[] {
  const problems: string[] = [];
  const byId = new Map<string, Section>();
  for (const s of manifest.sections) {
    if (byId.has(s.id)) problems.push(`${MANIFEST}: duplicate section id "${s.id}". Fix: give each section one entry.`);
    else byId.set(s.id, s);
  }

  const owners = {
    path: new Map<string, string>(),
    namespace: new Map<string, string>(),
    unit: new Map<string, string>(),
  };
  const claim = (kind: 'path' | 'namespace' | 'unit', key: string, s: Section): void => {
    const first = owners[kind].get(key);
    if (first === undefined) owners[kind].set(key, s.id);
    else if (first !== s.id) {
      const label = kind === 'unit' ? 'unit project' : kind;
      problems.push(`${MANIFEST}: ${label} "${key}" is ${kind === 'path' ? 'owned' : 'used'} by both "${first}" and "${s.id}". Fix: each section needs its own ${label}.`);
    }
  };

  for (const s of manifest.sections) {
    s.paths.forEach((p) => claim('path', p, s));
    claim('namespace', s.namespace, s);
    claim('unit', s.suites.unit, s);
    if (s.suites.unit !== s.id) {
      problems.push(`section "${s.id}": unit project is "${s.suites.unit}", but the Vitest project is named after the section. Fix: set suites.unit to "${s.id}".`);
    }

    for (const dep of s.dependsOn) {
      if (dep === s.id) {
        problems.push(`section "${s.id}" depends on itself. Fix: remove "${dep}" from its dependsOn.`);
        continue;
      }
      const target = byId.get(dep);
      if (target === undefined) {
        if (PACKAGES.has(dep)) {
          if (isWeb(s) && dep !== 'shared') {
            problems.push(`web section "${s.id}" depends on "${dep}", but web sections see only shared (ADR-0007 rule 5). Fix: use "shared", or move the code the web needs into shared.`);
          }
          continue;
        }
        problems.push(
          `section "${s.id}" depends on "${dep}", which is neither a section in ${MANIFEST} nor a package (${[...PACKAGES].join(', ')}). Fix: correct the name, or add the section to ${MANIFEST} and the table in ${ARCHITECTURE_DOC}.`,
        );
        continue;
      }
      if (target.id === 'service') {
        problems.push(`nothing may depend on "service"; section "${s.id}" does (service composes every section). Fix: remove "service" from the dependsOn of "${s.id}".`);
      } else if (isWeb(s) && !isWeb(target)) {
        problems.push(`web section "${s.id}" depends on "${dep}", but web sections see only shared and other web sections (ADR-0007 rule 5). Fix: remove it, or move the shared part into shared.`);
      } else if (!isWeb(s) && isWeb(target) && !(WEB_LIBRARIES.has(target.id) && s.paths.some((p) => p.startsWith('web/')))) {
        problems.push(`section "${s.id}" depends on web section "${dep}"; server sections cannot import web code. Fix: remove it, or move the shared part into shared.`);
      } else if (typeof s.tier === 'number' && typeof target.tier === 'number' && target.tier > s.tier) {
        problems.push(
          `section "${s.id}" (tier ${s.tier}) depends on "${dep}" (tier ${target.tier}); tiers point down (ADR-0007 rule 1). Fix: remove the dependency, move the code it needs into a lower tier, or move "${s.id}" up.`,
        );
      }
    }
  }

  problems.push(...findCycles(byId));
  return problems;
}

function findCycles(byId: Map<string, Section>): string[] {
  const problems: string[] = [];
  const state = new Map<string, 'open' | 'done'>();
  const stack: string[] = [];
  const visit = (id: string): void => {
    state.set(id, 'open');
    stack.push(id);
    for (const dep of byId.get(id)?.dependsOn ?? []) {
      if (dep === id || !byId.has(dep)) continue;
      const seen = state.get(dep);
      if (seen === 'open') {
        const cycle = [...stack.slice(stack.indexOf(dep)), dep];
        problems.push(`dependency cycle: ${cycle.join(' -> ')}. Fix: break the cycle by removing one edge, or by moving the shared code down a tier.`);
      } else if (seen === undefined) visit(dep);
    }
    stack.pop();
    state.set(id, 'done');
  };
  for (const id of byId.keys()) if (!state.has(id)) visit(id);
  return problems;
}

// ---------------------------------------------------------------------------------------------------------------
// Against the Sections table

const describeProof = (proof: ArchProof | Section['suites']['proof']): string =>
  proof.kind === 'e2e' ? JSON.stringify(proof.path) : proof.kind === 'integration' ? 'integration' : 'unrecognised';

export function checkAgainstArchitecture(manifest: Manifest, rows: ArchRow[]): string[] {
  const problems: string[] = [];
  const doc = ARCHITECTURE_DOC;
  const rowFor = new Map(rows.map((r) => [r.id, r]));
  const sectionFor = new Map(manifest.sections.map((s) => [s.id, s]));
  const fixBoth = `Fix: make ${MANIFEST} match the table (the table wins), or change the table and ADR-0007 together.`;

  for (const row of rows) {
    if (!sectionFor.has(row.id)) problems.push(`section "${row.id}" is in ${doc} but not in ${MANIFEST}. Fix: add it to ${MANIFEST}.`);
  }
  for (const s of manifest.sections) {
    const row = rowFor.get(s.id);
    if (row === undefined) {
      problems.push(`section "${s.id}" is in ${MANIFEST} but not in the Sections table of ${doc}. Fix: add a row for it (and an ADR-0007 update), or remove it from ${MANIFEST}.`);
      continue;
    }
    if (s.tier !== row.tier) problems.push(`section "${s.id}": tier is ${s.tier} in ${MANIFEST} but ${row.tier} in ${doc}. ${fixBoth}`);

    const expectedDeps = row.dependsOn.includes('*')
      ? rows.filter((r) => typeof r.tier === 'number' && r.id !== row.id).map((r) => r.id)
      : row.dependsOn;
    for (const dep of s.dependsOn) {
      if (!expectedDeps.includes(dep)) problems.push(`section "${s.id}": dependsOn has "${dep}", which the table does not list. ${fixBoth}`);
    }
    for (const dep of expectedDeps) {
      if (!s.dependsOn.includes(dep)) problems.push(`section "${s.id}": dependsOn lacks "${dep}", which the table lists. ${fixBoth}`);
    }

    for (const epic of s.epics) {
      if (!row.epics.includes(epic)) problems.push(`section "${s.id}": epics has "${epic}", which the table does not list. ${fixBoth}`);
    }
    for (const epic of row.epics) {
      if (!s.epics.includes(epic)) problems.push(`section "${s.id}": epics lack "${epic}", which the table lists. ${fixBoth}`);
    }

    for (const name of row.empty) {
      problems.push(`section "${s.id}": the "${name}" cell is empty in ${doc}. Fix: fill it in (AC-F00-8.1 needs every column for every section).`);
    }
    if (s.namespace !== row.namespace && row.namespace !== '') {
      problems.push(`section "${s.id}": namespace is "${s.namespace}" in ${MANIFEST} but "${row.namespace}" in ${doc}. ${fixBoth}`);
    }
    if (s.namespace !== `prdash:${s.id}`) {
      problems.push(`section "${s.id}": namespace is "${s.namespace}", expected "prdash:${s.id}". Fix: set namespace to "prdash:${s.id}" (constitution XI).`);
    }

    const proof = s.suites.proof;
    const same = row.proof.kind === proof.kind && (row.proof.kind !== 'e2e' || (proof.kind === 'e2e' && row.proof.path === proof.path));
    if (!same) {
      problems.push(`section "${s.id}": proof suite is ${describeProof(proof)} in ${MANIFEST} but ${describeProof(row.proof)} in ${doc}. ${fixBoth}`);
    }
  }
  return problems;
}

// ---------------------------------------------------------------------------------------------------------------

export function checkSections(input: { manifest: Manifest; schema: Schema; architecture: string }): string[] {
  const shape = checkSchema(input.manifest, input.schema);
  if (shape.length > 0) return shape;
  let rows: ArchRow[];
  try {
    rows = parseArchitectureTable(input.architecture);
  } catch (error) {
    return [`${(error as Error).message} Fix: restore the "## Sections" table in ${ARCHITECTURE_DOC}.`];
  }
  return [...checkGraph(input.manifest), ...checkAgainstArchitecture(input.manifest, rows)];
}

function main(): number {
  const root = fileURLToPath(new URL('..', import.meta.url));
  const read = (path: string): string => readFileSync(`${root}${path}`, 'utf8');
  let manifest: Manifest;
  let schema: Schema;
  try {
    manifest = JSON.parse(read(MANIFEST)) as Manifest;
    schema = JSON.parse(read('scripts/schema/sections.schema.json')) as Schema;
  } catch (error) {
    process.stderr.write(`check:sections: cannot read ${MANIFEST} or its schema: ${(error as Error).message}\n`);
    return 1;
  }
  const dir = `${root}${ARCHITECTURE_DIR}`;
  const files = Object.fromEntries(readdirSync(dir).filter((f) => f.endsWith('.md')).map((f) => [f, readFileSync(`${dir}/${f}`, 'utf8')]));
  const architecture = combineSectionFiles(files);
  if (process.argv.includes('--table')) {
    // The whole table, in the order of sections.json, for reading.
    const byId = new Map(Object.entries(files).map(([f, text]) => [f.replace(/\.md$/, ''), text]));
    process.stdout.write(`${combineSectionFiles(Object.fromEntries(manifest.sections.flatMap((x) => (byId.has(x.id) ? [[`${String(manifest.sections.indexOf(x)).padStart(3, '0')}-${x.id}`, byId.get(x.id) ?? '']] : []))))}\n`);
    return 0;
  }
  const problems = checkSections({ manifest, schema, architecture });
  if (problems.length > 0) {
    process.stderr.write(`check:sections failed with ${problems.length} problem${problems.length === 1 ? '' : 's'}:\n${problems.map((p) => `  - ${p}`).join('\n')}\n`);
    return 1;
  }
  process.stdout.write(`check:sections: ${manifest.sections.length} sections match the ${String(Object.keys(files).length)} files in ${ARCHITECTURE_DOC}\n`);
  return 0;
}

if (process.argv[1] !== undefined && import.meta.url === pathToFileURL(process.argv[1]).href) process.exitCode = main();
