import { describe, expect, it } from 'vitest';
import { checkArchitectureDoc, checkDocs, checkLinks } from '../check-docs.js';
import { fileURLToPath } from 'node:url';

describe('checkLinks', () => {
  const exists = (known: string[]) => (path: string) => known.includes(path);

  it('accepts a link to a file or folder that exists, relative to the linking file', () => {
    const files = { 'docs/a.md': 'See [b](b.md), [c](../specs/c.md#part) and [dir](sub/).' };
    expect(checkLinks(files, exists(['docs/b.md', 'specs/c.md', 'docs/sub']))).toEqual([]);
  });

  it('names the file, the link and the path it resolved to when the target is missing', () => {
    const problems = checkLinks({ 'docs/a.md': 'See [b](missing.md).' }, exists([]));
    expect(problems).toEqual(['docs/a.md: link "missing.md" points to docs/missing.md, which does not exist. Fix: correct the path.']);
  });

  it('ignores web links, mail links, anchors, links in code, and absolute web paths', () => {
    const text = ['[w](https://example.com/x)', '[m](mailto:a@b.c)', '[a](#top)', '`[c](nope.md)`', '```\n[f](nope.md)\n```'].join('\n');
    expect(checkLinks({ 'a.md': text }, exists([]))).toEqual([]);
  });

  it('checks image links too, and links with a title', () => {
    expect(checkLinks({ 'a.md': '![x](img/x.png) [t](b.md "Title")' }, exists(['b.md']))).toEqual([
      'a.md: link "img/x.png" points to img/x.png, which does not exist. Fix: correct the path.',
    ]);
  });
});

describe('checkArchitectureDoc @AC-F00-1.1', () => {
  const adrs = ['0001-tech-stack.md', '0002-local-first-sqlite.md'];
  const doc = [
    '# Architecture',
    '```mermaid\nC4Context\n  title x\n```',
    '```mermaid\nC4Container\n  title x\n```',
    '### Component view',
    '```mermaid\nflowchart TB\n  a --> b\n```',
    '[docs/architecture/ac-owners.md](architecture/ac-owners.md)',
    '[0001](adr/0001-tech-stack.md) [0002](adr/0002-local-first-sqlite.md)',
  ].join('\n');

  it('accepts a document with the three views, every ADR linked and the AC owners linked', () => {
    expect(checkArchitectureDoc(doc, adrs)).toEqual([]);
  });

  it('names a missing view', () => {
    expect(checkArchitectureDoc(doc.replace('C4Container', 'flowchart'), adrs)[0]).toMatch(/no C4Container diagram/);
    expect(checkArchitectureDoc(doc.replace('C4Context', 'flowchart'), adrs)[0]).toMatch(/no C4Context diagram/);
    expect(checkArchitectureDoc(doc.replace('### Component view', '### Other'), adrs)[0]).toMatch(/no component view/);
  });

  it('names an ADR that the document does not link', () => {
    expect(checkArchitectureDoc(doc.replace('adr/0002-local-first-sqlite.md', 'adr/x.md'), adrs)[0]).toMatch(
      /does not link ADR docs\/adr\/0002-local-first-sqlite\.md\. Fix: add it to the Decisions list/,
    );
  });

  it('requires the link to the AC owners table', () => {
    expect(checkArchitectureDoc(doc.replaceAll('architecture/ac-owners.md', 'x.md'), adrs)[0]).toMatch(/does not link docs\/architecture\/ac-owners\.md/);
  });
});

describe('this repository', () => {
  it('passes check:docs: AC owners up to date, links resolve, the architecture overview is complete', () => {
    expect(checkDocs(fileURLToPath(new URL('../../', import.meta.url)))).toEqual([]);
  });
});
