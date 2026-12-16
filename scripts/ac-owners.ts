/**
 * AC owners (AC-F00-1.2): every acceptance criterion of every feature epic F01-F18 has one owning section.
 * Reads the epics from docs/architecture/epics.snapshot.json, the rules for epics served by several sections from
 * docs/architecture/ac-owner-rules.json, and the epics each section serves from sections.json; writes
 * docs/architecture/ac-owners.md. Fails on an AC with no owner.
 *
 *   tsx scripts/ac-owners.ts            check: the committed ac-owners.md is what the inputs produce (offline; run by check:docs)
 *   tsx scripts/ac-owners.ts --write    rewrite ac-owners.md from the committed snapshot and rules
 *   tsx scripts/ac-owners.ts --refresh  refetch the epics with `gh`, rewrite the snapshot and ac-owners.md
 */
import { spawnSync } from 'node:child_process';
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { fileURLToPath, pathToFileURL } from 'node:url';
import type { Manifest } from './check-sections.js';

export interface EpicSnapshot {
  epic: string;
  number: number;
  title: string;
  /** The AC lines of the epic body only (see reduceBody). */
  body: string;
}

export interface Snapshot {
  version: 1;
  epics: EpicSnapshot[];
}

export interface Rule {
  /** An AC id, or a prefix ending in `*`. */
  match: string;
  section: string;
}

export interface Rules {
  version: 1;
  rules: Rule[];
  /** Ids the epics define twice today; each is a defect to fix in the epic, then remove here. */
  knownDuplicates?: string[];
}

export interface EpicAc {
  id: string;
  text: string;
  summary: string;
  ticked: boolean;
}

export interface AcOwner {
  id: string;
  epic: string;
  owner: string;
  via: string;
  summary: string;
}

const REPO = process.env.AC_OWNERS_REPO ?? 'wdonaldson/side-car';
const SNAPSHOT = 'docs/architecture/epics.snapshot.json';
const RULES = 'docs/architecture/ac-owner-rules.json';
const OUTPUT = 'docs/architecture/ac-owners.md';
const AC_LINE = /^\s*[-*]\s*(?:\[([ xX])\]\s*)?\*\*(AC-F\d{2}-\d+\.\d+)\*\*\s*(.*)$/;

export function parseEpicTitle(title: string): string | undefined {
  return /^Epic:\s*(F\d{2})\b/.exec(title)?.[1];
}

const plain = (text: string): string => text.replace(/\*\*|`/g, '').replace(/\s+/g, ' ').trim();

export function parseEpicAcs(body: string): EpicAc[] {
  const acs: EpicAc[] = [];
  for (const line of body.split('\n')) {
    const m = AC_LINE.exec(line);
    if (m?.[2] === undefined) continue;
    const text = m[3] ?? '';
    const then = /\*\*then\*\*\s*(.*)$/.exec(text)?.[1] ?? text;
    acs.push({ id: m[2], text, summary: plain(then).replace(/\.$/, '').slice(0, 100), ticked: m[1] === 'x' || m[1] === 'X' });
  }
  return acs;
}

/** Keeps only the AC lines of an epic body, each cut to 300 characters, so the snapshot stays small. */
export function reduceBody(body: string): string {
  return body
    .split('\n')
    .filter((l) => AC_LINE.test(l))
    .map((l) => l.slice(0, 300))
    .join('\n');
}

const ruleMatches = (rule: Rule, ac: EpicAc): boolean => (rule.match.endsWith('*') ? ac.id.startsWith(rule.match.slice(0, -1)) : ac.id === rule.match);

export function assignOwners(input: { snapshot: Snapshot; rules: Rules; manifest: Manifest }): { owners: AcOwner[]; problems: string[] } {
  const { snapshot, rules, manifest } = input;
  const problems: string[] = [];
  const owners: AcOwner[] = [];
  const sections = new Map(manifest.sections.map((s) => [s.id, s]));
  const used = new Set<Rule>();
  const known = new Set(rules.knownDuplicates ?? []);
  const seen = new Map<string, number>();
  const rulesFile = RULES;

  for (const rule of rules.rules) {
    if (!sections.has(rule.section)) problems.push(`rule ${rule.match} names section "${rule.section}", which is not in sections.json. Fix: correct the name in ${rulesFile}.`);
  }

  for (const epic of snapshot.epics) {
    const serving = manifest.sections.filter((s) => s.epics.includes(epic.epic)).map((s) => s.id);
    const acs = parseEpicAcs(epic.body);
    const counts = new Map<string, number>();
    for (const a of acs) {
      counts.set(a.id, (counts.get(a.id) ?? 0) + 1);
      seen.set(a.id, (seen.get(a.id) ?? 0) + 1);
    }
    for (const [id, n] of counts) {
      if (n > 1 && !known.has(id)) problems.push(`${id} is defined ${n} times in ${epic.epic}. Fix: renumber all but one in the epic (AC ids are unique and never change meaning).`);
    }

    for (const ac of acs) {
      const rule = rules.rules.find((r) => ruleMatches(r, ac));
      if (rule !== undefined) used.add(rule);
      if ((counts.get(ac.id) ?? 0) > 1 && !known.has(ac.id)) continue; // reported above
      let owner: string | undefined;
      let via: string;
      if (rule !== undefined) {
        owner = rule.section;
        via = `rule ${rule.match}`;
      } else if (serving.length === 1) {
        owner = serving[0];
        via = 'only section';
      } else if (serving.length === 0) {
        problems.push(`${ac.id} has no owner: no section lists ${epic.epic} in its epics. Fix: add ${epic.epic} to the epics of the section that serves it (sections.json and docs/architecture.md).`);
        continue;
      } else {
        problems.push(`${ac.id} has no owner: ${epic.epic} is served by ${serving.join(', ')}. Fix: add a rule to ${rulesFile} naming the owner.`);
        continue;
      }
      const target = owner === undefined ? undefined : sections.get(owner);
      if (target === undefined) continue; // already reported as an unknown section in a rule
      if (!target.epics.includes(epic.epic)) {
        problems.push(`${ac.id} is owned by ${owner}, which does not list ${epic.epic} in its epics. Fix: add ${epic.epic} to ${owner}'s epics (sections.json and docs/architecture.md), or change the rule.`);
        continue;
      }
      owners.push({ id: ac.id, epic: epic.epic, owner: target.id, via, summary: ac.summary });
    }
  }

  for (const id of known) {
    if ((seen.get(id) ?? 0) < 2) problems.push(`knownDuplicates lists ${id}, which is not repeated in its epic. Fix: remove it from ${rulesFile}.`);
  }
  for (const rule of rules.rules) {
    if (!used.has(rule) && sections.has(rule.section)) {
      problems.push(`rule ${rule.match} matches no AC. Fix: remove it from ${rulesFile} (or move it before the rule that takes its ACs).`);
    }
  }
  return { owners, problems };
}

const cell = (text: string): string => text.replace(/\|/g, '\\|');

export function renderOwners(owners: AcOwner[], snapshot: Snapshot, rules: Rules): string {
  const epics = [...new Set(owners.map((o) => o.epic))];
  const perSection = new Map<string, { count: number; epics: Set<string> }>();
  for (const o of owners) {
    const entry = perSection.get(o.owner) ?? { count: 0, epics: new Set<string>() };
    entry.count += 1;
    entry.epics.add(o.epic);
    perSection.set(o.owner, entry);
  }
  const out = [
    '# AC owners',
    '',
    `Generated by \`npm run ac-owners:refresh\` from the epics (${SNAPSHOT}), the rules for epics served by several sections (${RULES}) and the epics of each section in \`sections.json\`. Do not edit by hand: \`npm run check:docs\` fails when this file is out of date. AC-F00-1.2.`,
    '',
    `${owners.length} ACs in ${epics.length} epics; every one has one owning section.`,
    '',
    '## By section',
    '',
    '| Section | ACs | Epics |',
    '|---|---|---|',
    ...[...perSection.entries()].sort(([a], [b]) => a.localeCompare(b)).map(([id, e]) => `| ${id} | ${e.count} | ${[...e.epics].sort().join(', ')} |`),
    '',
  ];
  for (const epic of snapshot.epics) {
    const rows = owners.filter((o) => o.epic === epic.epic);
    if (rows.length === 0) continue;
    out.push(`## ${epic.title.replace(/^Epic:\s*/, '')} (#${epic.number})`, '', '| AC | Owner | Why | Then |', '|---|---|---|---|');
    for (const r of rows) out.push(`| ${r.id} | ${r.owner} | ${cell(r.via)} | ${cell(r.summary)} |`);
    out.push('');
  }
  if ((rules.knownDuplicates ?? []).length > 0) {
    out.push('## Known repeated AC ids', '', `These ids are defined twice in their epic and each occurrence has its own row above. The epic must renumber one; then remove the id from knownDuplicates in ${RULES}: ${(rules.knownDuplicates ?? []).join(', ')}.`, '');
  }
  return out.join('\n');
}

export function checkOwnersFile(committed: string | undefined, rendered: string): string[] {
  if (committed === undefined) return [`${OUTPUT} does not exist. Fix: run \`npm run ac-owners:refresh\`.`];
  return committed === rendered ? [] : [`${OUTPUT} is out of date with the epics snapshot, the rules or sections.json. Fix: run \`npm run ac-owners:refresh\` (or \`npx tsx scripts/ac-owners.ts --write\` offline) and commit the result.`];
}

/** Everything check:docs needs from this module: the problems, or none. Offline. */
export function checkAcOwners(root: string): string[] {
  const read = (p: string): string | undefined => (existsSync(`${root}${p}`) ? readFileSync(`${root}${p}`, 'utf8') : undefined);
  const snapshot = read(SNAPSHOT);
  const rules = read(RULES);
  const manifest = read('sections.json');
  if (snapshot === undefined || rules === undefined || manifest === undefined) {
    return [`${SNAPSHOT}, ${RULES} and sections.json must all exist. Fix: run \`npm run ac-owners:refresh\`.`];
  }
  const snap = JSON.parse(snapshot) as Snapshot;
  const parsedRules = JSON.parse(rules) as Rules;
  const { owners, problems } = assignOwners({ snapshot: snap, rules: parsedRules, manifest: JSON.parse(manifest) as Manifest });
  if (problems.length > 0) return problems;
  return checkOwnersFile(read(OUTPUT), renderOwners(owners, snap, parsedRules));
}

function fetchSnapshot(): Snapshot {
  const r = spawnSync('gh', ['issue', 'list', '--repo', REPO, '--label', 'type:epic', '--state', 'all', '--limit', '100', '--json', 'number,title,body'], {
    encoding: 'utf8',
    maxBuffer: 64 * 1024 * 1024,
  });
  if (r.status !== 0) throw new Error(`gh issue list failed: ${r.stderr.trim() || 'is gh installed and signed in?'}`);
  const issues = JSON.parse(r.stdout) as { number: number; title: string; body: string }[];
  const epics: EpicSnapshot[] = [];
  for (const i of issues) {
    const epic = parseEpicTitle(i.title);
    if (epic !== undefined && epic !== 'F00') epics.push({ epic, number: i.number, title: i.title, body: reduceBody(i.body) });
  }
  epics.sort((a, b) => a.epic.localeCompare(b.epic));
  return { version: 1, epics };
}

function main(args: string[]): number {
  const root = fileURLToPath(new URL('..', import.meta.url));
  if (!args.includes('--refresh') && !args.includes('--write')) {
    const problems = checkAcOwners(root);
    if (problems.length > 0) {
      process.stderr.write(`ac-owners failed with ${problems.length} problem${problems.length === 1 ? '' : 's'}:\n${problems.map((p) => `  - ${p}`).join('\n')}\n`);
      return 1;
    }
    process.stdout.write(`ac-owners: ${OUTPUT} is up to date.\n`);
    return 0;
  }
  let snapshot: Snapshot;
  try {
    snapshot = args.includes('--refresh') ? fetchSnapshot() : (JSON.parse(readFileSync(`${root}${SNAPSHOT}`, 'utf8')) as Snapshot);
  } catch (error) {
    process.stderr.write(`ac-owners: ${(error as Error).message}\n`);
    return 1;
  }
  const rules = JSON.parse(readFileSync(`${root}${RULES}`, 'utf8')) as Rules;
  const manifest = JSON.parse(readFileSync(`${root}sections.json`, 'utf8')) as Manifest;
  const { owners, problems } = assignOwners({ snapshot, rules, manifest });
  if (problems.length > 0) {
    process.stderr.write(`ac-owners failed with ${problems.length} problem${problems.length === 1 ? '' : 's'}; nothing written:\n${problems.map((p) => `  - ${p}`).join('\n')}\n`);
    return 1;
  }
  if (args.includes('--refresh')) writeFileSync(`${root}${SNAPSHOT}`, `${JSON.stringify(snapshot, null, 2)}\n`);
  writeFileSync(`${root}${OUTPUT}`, renderOwners(owners, snapshot, rules));
  process.stdout.write(`ac-owners: wrote ${OUTPUT} (${owners.length} ACs in ${new Set(owners.map((o) => o.epic)).size} epics).\n`);
  return 0;
}

if (process.argv[1] !== undefined && import.meta.url === pathToFileURL(process.argv[1]).href) process.exitCode = main(process.argv.slice(2));
