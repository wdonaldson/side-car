import { readdirSync, readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { checkWorkflow, checkWorkflows } from '../check-workflows.js';

const SHA = '3d3c42e5aac5ba805825da76410c181273ba90b1';
const good = `name: x
on:
  pull_request:
permissions:
  contents: read
jobs:
  a:
    runs-on: ubuntu-latest
    steps:
      - uses: actions/checkout@${SHA} # v7.0.1
      - uses: ./local-action
      - run: echo \${{ github.token }}
`;

describe('checkWorkflow', () => {
  it('fails a workflow GitHub cannot load: a plain scalar holding ": " (the #293 Dependabot step), naming the line', () => {
    const bad = good.replace('      - run: echo ${{ github.token }}', '      - run: echo "::notice::not a feature build: no task needed."');
    const problems = checkWorkflow('a.yml', bad);
    expect(problems).toHaveLength(1);
    expect(problems[0]).toMatch(/^a\.yml at line 12: not valid YAML, so GitHub will not load this workflow/);
    expect(problems[0]).toMatch(/Fix: quote the value, or use a block scalar/);
    // the same text as a block scalar is fine
    expect(checkWorkflow('a.yml', good.replace('      - run: echo ${{ github.token }}', '      - run: |\n          echo "::notice::not a feature build: no task needed."'))).toEqual([]);
  });

  it('accepts a pinned, read-only pull_request workflow', () => {
    expect(checkWorkflow('a.yml', good)).toEqual([]);
  });

  it('fails an action pinned by tag or branch, naming the line', () => {
    expect(checkWorkflow('a.yml', good.replace(`@${SHA} # v7.0.1`, '@v4'))).toEqual([
      'a.yml:10: "actions/checkout@v4" is not pinned by a full commit SHA. Fix: use owner/repo@<40 hex characters> # vX.Y.Z.',
    ]);
    expect(checkWorkflow('a.yml', good.replace(`@${SHA} # v7.0.1`, '@main'))).toHaveLength(1);
  });

  it('fails a short SHA, and a pinned action with no version comment', () => {
    expect(checkWorkflow('a.yml', good.replace(SHA, SHA.slice(0, 12)))).toHaveLength(1);
    expect(checkWorkflow('a.yml', good.replace(' # v7.0.1', ''))).toEqual([expect.stringContaining('has no version comment')]);
  });

  it('requires top-level permissions, and read only', () => {
    expect(checkWorkflow('a.yml', good.replace('permissions:\n  contents: read\n', ''))).toEqual([expect.stringContaining('no top-level "permissions:"')]);
    expect(checkWorkflow('a.yml', good.replace('contents: read', 'contents: write'))).toEqual([expect.stringContaining('grant write access')]);
    expect(checkWorkflow('a.yml', good.replace('permissions:\n  contents: read', 'permissions: write-all'))).toEqual([expect.stringContaining('grant write access')]);
  });

  it('allows a job to ask for more than the top level', () => {
    expect(checkWorkflow('a.yml', good.replace('    runs-on', '    permissions:\n      pull-requests: write\n    runs-on'))).toEqual([]);
  });

  it('fails pull_request_target and any secret but the automatic token', () => {
    expect(checkWorkflow('a.yml', good.replace('pull_request:', 'pull_request_target:'))).toEqual([expect.stringContaining('pull_request_target')]);
    expect(checkWorkflow('a.yml', `${good}      - run: echo \${{ secrets.NPM_TOKEN }}\n`)).toEqual([expect.stringContaining('secrets.NPM_TOKEN')]);
    expect(checkWorkflow('a.yml', `${good}      - run: echo \${{ secrets.GITHUB_TOKEN }}\n`)).toEqual([]);
  });

  it('ignores a comment that mentions them', () => {
    expect(checkWorkflow('a.yml', `# never pull_request_target, never uses: x@v1\n${good}`)).toEqual([]);
  });
});

describe('the repository workflows', () => {
  it('keep every rule, and there is a ci workflow', () => {
    const root = fileURLToPath(new URL('../../.github/workflows/', import.meta.url));
    const files = Object.fromEntries(readdirSync(root).filter((n) => /\.ya?ml$/.test(n)).map((n) => [`.github/workflows/${n}`, readFileSync(`${root}${n}`, 'utf8')]));
    expect(Object.keys(files)).toEqual(expect.arrayContaining(['.github/workflows/ci.yml', '.github/workflows/pr-checks.yml', '.github/workflows/claim.yml']));
    expect(checkWorkflows(files)).toEqual([]);
  });

  it('reports a repository with no workflow', () => {
    expect(checkWorkflows({})).toEqual([expect.stringContaining('no workflow')]);
  });
});
