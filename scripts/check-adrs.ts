/**
 * check:adrs (AC-F00-3.1). Every ADR listed in docs/adr/README.md must:
 *   - exist, and every numbered ADR file must be listed;
 *   - carry a `- Status:` line that starts with Accepted, Superseded or Proposed, and agree with the README;
 *   - if Proposed, link the decision that will settle it; if Superseded, name the ADR that replaces it;
 *   - have non-empty "Consequences" and "Alternatives considered" sections.
 *   - ADR-0001 (the tech stack) is listed and is Accepted or Superseded, which unblocks the scaffold (AC-F00-3.2).
 * Every problem names the ADR and ends with the fix.
 */
import { readdirSync, readFileSync } from 'node:fs';
import { fileURLToPath, pathToFileURL } from 'node:url';

export type AdrStatus = 'Accepted' | 'Proposed' | 'Superseded';

export interface ReadmeRow {
  number: string;
  file: string;
  decision: string;
  status: string;
}

export interface Adr {
  /** The number in the title, `# 0007: ...`. */
  number?: string;
  /** The text after `- Status:`. */
  statusLine?: string;
  /** The first word of the status when it is one of the three allowed. */
  status?: AdrStatus;
  /** `undefined`: no such section; `false`: the section is empty; `true`: it has a body. */
  consequences?: boolean;
  alternatives?: boolean;
}

export interface AdrInput {
  /** docs/adr/README.md */
  readme: string;
  /** File name to content, for the ADR files that exist. */
  files: Record<string, string>;
  /** Every file name in docs/adr. */
  directory: string[];
}

const DIR = 'docs/adr';
const STATUSES: readonly AdrStatus[] = ['Accepted', 'Proposed', 'Superseded'];
const TEMPLATE = `${DIR}/0000-template.md`;

const firstStatus = (text: string): AdrStatus | undefined => {
  const word = /^\**\s*(Accepted|Proposed|Superseded)\b/.exec(text.trim());
  return STATUSES.find((s) => s === word?.[1]);
};

const cells = (line: string): string[] =>
  line
    .trim()
    .replace(/^\|/, '')
    .replace(/\|$/, '')
    .split('|')
    .map((c) => c.trim());

/** The table whose header is `ADR | Decision | Status`. */
export function parseReadmeTable(markdown: string): ReadmeRow[] {
  const lines = markdown.split('\n');
  const header = lines.findIndex((l) => {
    const c = cells(l);
    return l.trimStart().startsWith('|') && c[0] === 'ADR' && c[1] === 'Decision' && c[2] === 'Status';
  });
  if (header < 0) throw new Error(`${DIR}/README.md has no ADR table (header "| ADR | Decision | Status |").`);
  const rows: ReadmeRow[] = [];
  for (const line of lines.slice(header + 2)) {
    if (!line.trimStart().startsWith('|')) break;
    const [first = '', decision = '', status = ''] = cells(line);
    const link = /^\[(\d{4})\]\(([^)]+)\)$/.exec(first);
    if (link?.[1] === undefined || link[2] === undefined) continue;
    rows.push({ number: link[1], file: link[2], decision, status });
  }
  return rows;
}

export function parseAdr(markdown: string): Adr {
  const adr: Adr = {};
  const title = /^#\s+(\d{4}):/m.exec(markdown);
  if (title?.[1] !== undefined) adr.number = title[1];
  const status = /^- Status:\s*(.*)$/m.exec(markdown);
  if (status?.[1] !== undefined) {
    adr.statusLine = status[1].trim();
    const word = firstStatus(adr.statusLine);
    if (word !== undefined) adr.status = word;
  }

  let fenced = false;
  let current: 'consequences' | 'alternatives' | 'other' | undefined;
  for (const line of markdown.split('\n')) {
    if (/^\s*```/.test(line)) {
      fenced = !fenced;
      if (current !== undefined && current !== 'other') adr[current] = true;
      continue;
    }
    if (fenced) {
      if (current !== undefined && current !== 'other') adr[current] = true;
      continue;
    }
    const heading = /^##\s+(.*?)\s*$/.exec(line);
    if (heading?.[1] !== undefined) {
      const text = heading[1];
      if (/^consequences\b/i.test(text)) {
        current = 'consequences';
        adr.consequences ??= false;
      } else if (/^alternatives\b/i.test(text)) {
        current = 'alternatives';
        adr.alternatives ??= false;
      } else current = 'other';
      continue;
    }
    if (current !== undefined && current !== 'other' && line.trim() !== '') adr[current] = true;
  }
  return adr;
}

const short = (text: string): string => (text.length > 60 ? `${text.slice(0, 57)}...` : text);

export function checkAdrs(input: AdrInput): string[] {
  const problems: string[] = [];
  const rows = parseReadmeTable(input.readme);
  const listed = new Set(rows.map((r) => r.number));
  const listedFiles = new Set(rows.map((r) => r.file));

  for (const name of input.directory) {
    if (/^\d{4}-.*\.md$/.test(name) && !name.startsWith('0000-') && !listedFiles.has(name)) {
      problems.push(`${DIR}/${name} is not listed in ${DIR}/README.md. Fix: add a row for it to the table, or delete the file.`);
    }
  }

  if (!listed.has('0001')) problems.push(`ADR-0001 (the tech stack) is not listed in ${DIR}/README.md. Fix: list it; the scaffold depends on it being Accepted (AC-F00-3.2).`);

  for (const row of rows) {
    const id = `ADR-${row.number}`;
    const path = `${DIR}/${row.file}`;
    const text = input.files[row.file];
    if (text === undefined) {
      problems.push(`${id} is listed in ${DIR}/README.md but ${path} does not exist. Fix: add the file (copy ${TEMPLATE}), or remove the row.`);
      continue;
    }
    const adr = parseAdr(text);
    const where = `${id} (${path})`;

    if (row.number === '0001' && adr.status === 'Proposed') {
      problems.push(`${where} is Proposed, but the scaffold waits for the tech stack to be Accepted (AC-F00-3.2). Fix: have the owner accept it (or supersede it with an Accepted ADR).`);
    }

    if (adr.number !== undefined && adr.number !== row.number) {
      problems.push(`${id}: the title says ${adr.number} but the file is ${row.file}. Fix: make the title number and the file name agree.`);
    }

    if (adr.statusLine === undefined) {
      problems.push(`${where} has no "- Status:" line. Fix: add "- Status: Accepted", "Proposed" or "Superseded by NNNN" under the title (see ${TEMPLATE}).`);
    } else if (adr.status === undefined) {
      problems.push(`${where}: status "${short(adr.statusLine)}" is not Accepted, Superseded or Proposed. Fix: start the status line with one of the three words.`);
    } else {
      const readmeStatus = firstStatus(row.status);
      if (readmeStatus !== adr.status) {
        problems.push(`${id}: ${DIR}/README.md says ${readmeStatus ?? `"${row.status}"`} but the file says ${adr.status}. Fix: make the README status match the file.`);
      }
      if (adr.status === 'Proposed' && !/\[[^\]]+\]\([^)]+\)/.test(adr.statusLine)) {
        problems.push(`${id} is Proposed but its status line links no decision. Fix: link the issue or owner decision that will settle it in the status line.`);
      }
      if (adr.status === 'Superseded') {
        const by = /superseded by\s+\[?(?:ADR-)?(\d{4})/i.exec(adr.statusLine);
        if (by?.[1] === undefined) {
          problems.push(`${id} is Superseded but its status line does not say which ADR supersedes it. Fix: write "Superseded by [ADR-NNNN](NNNN-name.md)".`);
        } else if (!listed.has(by[1])) {
          problems.push(`${where} is superseded by ADR-${by[1]}, which is not listed in ${DIR}/README.md. Fix: add that ADR, or correct the number.`);
        }
      }
    }

    for (const [key, heading] of [
      ['consequences', '## Consequences'],
      ['alternatives', '## Alternatives considered'],
    ] as const) {
      if (adr[key] === undefined) {
        problems.push(`${where} has no "${heading}" section. Fix: add it (${key === 'alternatives' ? 'each option and why it lost' : 'what becomes easier, what harder, what we must now do'}); see ${TEMPLATE}.`);
      } else if (!adr[key]) {
        problems.push(`${where}: the "${heading}" section is empty. Fix: write it; see ${TEMPLATE}.`);
      }
    }
  }
  return problems;
}

function main(): number {
  const dir = fileURLToPath(new URL('../docs/adr/', import.meta.url));
  const directory = readdirSync(dir);
  const files: Record<string, string> = {};
  for (const name of directory) if (/^\d{4}-.*\.md$/.test(name)) files[name] = readFileSync(`${dir}${name}`, 'utf8');
  let readme: string;
  try {
    readme = readFileSync(`${dir}README.md`, 'utf8');
  } catch (error) {
    process.stderr.write(`check:adrs: cannot read ${DIR}/README.md: ${(error as Error).message}\n`);
    return 1;
  }
  let problems: string[];
  let count: number;
  try {
    problems = checkAdrs({ readme, files, directory });
    count = parseReadmeTable(readme).length;
  } catch (error) {
    process.stderr.write(`check:adrs: ${(error as Error).message}\n`);
    return 1;
  }
  if (problems.length > 0) {
    process.stderr.write(`check:adrs failed with ${problems.length} problem${problems.length === 1 ? '' : 's'}:\n${problems.map((p) => `  - ${p}`).join('\n')}\n`);
    return 1;
  }
  process.stdout.write(`check:adrs: ${count} ADRs listed, each with a valid status, Consequences and Alternatives considered.\n`);
  return 0;
}

if (process.argv[1] !== undefined && import.meta.url === pathToFileURL(process.argv[1]).href) process.exitCode = main();
