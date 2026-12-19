/**
 * check:docs. The cheap documentation checks, run by `npm run ci`:
 *   1. docs/architecture/ac-owners.md is what the epics snapshot, the rules and sections.json produce, and every AC
 *      of F01-F18 has an owning section (AC-F00-1.2; scripts/ac-owners.ts);
 *   2. every relative link in every Markdown file points at a file or folder that exists;
 *   3. docs/security/threat-model.md covers every surface and STRIDE category, names a control and an existing (or planned)
 *      test for each threat, and has structural controls for principles IV and V (AC-F00-4.1, AC-F00-4.2; scripts/check-threats.ts);
 *   4. docs/architecture.md has the C4 context and container views and a component view, links every ADR in the
 *      ADR index, and links the AC owners table (AC-F00-1.1).
 * Not covered: "the spec moves with the code" (AGENTS.md); that needs a diff and stays a review rule.
 */
import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs';
import { posix } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { checkAcOwners } from './ac-owners.js';
import { parseReadmeTable } from './check-adrs.js';
import { checkThreats } from './check-threats.js';

const LINK = /!?\[[^\]]*\]\(([^)\s]+)(?:\s+"[^"]*")?\)/g;

const withoutCode = (markdown: string): string => markdown.replace(/```[\s\S]*?```/g, '').replace(/`[^`\n]*`/g, '');

export function checkLinks(files: Record<string, string>, exists: (path: string) => boolean): string[] {
  const problems: string[] = [];
  for (const [file, text] of Object.entries(files)) {
    for (const m of withoutCode(text).matchAll(LINK)) {
      const target = m[1] ?? '';
      if (/^([a-z][a-z0-9+.-]*:|#|\/)/i.test(target)) continue;
      const path = target.split('#')[0]?.split('?')[0] ?? '';
      if (path === '') continue;
      const resolved = posix.normalize(posix.join(posix.dirname(file), path)).replace(/\/$/, '');
      if (!exists(resolved)) problems.push(`${file}: link "${target}" points to ${resolved}, which does not exist. Fix: correct the path.`);
    }
  }
  return problems;
}

export function checkArchitectureDoc(doc: string, adrFiles: string[]): string[] {
  const problems: string[] = [];
  const name = 'docs/architecture.md';
  for (const kind of ['C4Context', 'C4Container']) {
    if (!new RegExp('```mermaid\\s*\\n\\s*' + kind + '\\b').test(doc)) {
      problems.push(`${name} has no ${kind} diagram. Fix: add the Mermaid ${kind} view (AC-F00-1.1).`);
    }
  }
  const heading = /^###\s+Component view\s*$/m.exec(doc);
  const rest = heading === null ? '' : doc.slice(heading.index + heading[0].length);
  const nextHeading = rest.search(/^#{1,3}\s/m);
  if (heading === null || !(nextHeading < 0 ? rest : rest.slice(0, nextHeading)).includes('```mermaid')) {
    problems.push(`${name} has no component view. Fix: add a "### Component view" heading with a Mermaid diagram (AC-F00-1.1).`);
  }
  for (const file of adrFiles) {
    if (!doc.includes(`adr/${file}`)) problems.push(`${name} does not link ADR docs/adr/${file}. Fix: add it to the Decisions list (every decision links to its ADR).`);
  }
  if (!doc.includes('architecture/ac-owners.md')) {
    problems.push(`${name} does not link docs/architecture/ac-owners.md. Fix: link the AC owners table (AC-F00-1.2).`);
  }
  return problems;
}

const SKIP = new Set(['node_modules', 'dist', '.git', '.claude', 'coverage', 'playwright-report', 'test-results', 'reports']);

function markdownFiles(root: string, dir = ''): string[] {
  const out: string[] = [];
  for (const e of readdirSync(`${root}${dir}`, { withFileTypes: true })) {
    if (e.isDirectory()) {
      // docs/contributing/ holds the parts of CONTRIBUTING.md, whose links are written for the assembled page (which is checked).
      if (!SKIP.has(e.name) && `${dir}${e.name}` !== '.specify/templates' && `${dir}${e.name}` !== 'docs/contributing') out.push(...markdownFiles(root, `${dir}${e.name}/`));
    } else if (e.name.endsWith('.md')) out.push(`${dir}${e.name}`);
  }
  return out;
}

export function checkDocs(root: string): string[] {
  const problems = [...checkAcOwners(root), ...checkThreats(root)];
  const files: Record<string, string> = {};
  for (const f of markdownFiles(root)) files[f] = readFileSync(`${root}${f}`, 'utf8');
  problems.push(...checkLinks(files, (p) => existsSync(`${root}${p}`) && (statSync(`${root}${p}`).isFile() || statSync(`${root}${p}`).isDirectory())));
  const adrFiles = parseReadmeTable(files['docs/adr/README.md'] ?? '').map((r) => r.file);
  problems.push(...checkArchitectureDoc(files['docs/architecture.md'] ?? '', adrFiles));
  return problems;
}

function main(): number {
  const root = fileURLToPath(new URL('..', import.meta.url));
  const problems = checkDocs(root);
  if (problems.length > 0) {
    process.stderr.write(`check:docs failed with ${problems.length} problem${problems.length === 1 ? '' : 's'}:\n${problems.map((p) => `  - ${p}`).join('\n')}\n`);
    return 1;
  }
  process.stdout.write('check:docs: AC owners up to date, threat model complete, Markdown links resolve, architecture overview complete.\n');
  return 0;
}

if (process.argv[1] !== undefined && import.meta.url === pathToFileURL(process.argv[1]).href) process.exitCode = main();
