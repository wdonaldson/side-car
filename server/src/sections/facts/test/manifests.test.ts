import { describe, expect, it } from 'vitest';
import { dependencyNames, dependencySupport, installHooks } from '../domain/manifests.js';
import { MAX_LINE, scanAddedLines } from '../domain/secrets.js';

// F17 T014 (AC-F17-4.1): what the content check reads out of manifests, and the secret-like lines it looks for.

const names = (path: string, text: string): string[] => {
  const r = dependencyNames(path, text);
  if (!r.ok) throw new Error('did not parse');
  return [...r.value].sort();
};

describe('install hooks', () => {
  it('reads every script npm runs on a plain install of a checkout, and nothing else', () => {
    const hooks = ['preinstall', 'install', 'postinstall', 'prepublish', 'preprepare', 'prepare', 'postprepare'];
    const scripts = Object.fromEntries([['build', 'tsc'], ['test', 't'], ['prepublishOnly', 'z'], ['prepack', 'y'], ...hooks.map((h) => [h, `run ${h}`])]);
    const r = installHooks(JSON.stringify({ scripts }));
    expect(r.ok && [...r.value.keys()].sort()).toEqual([...hooks].sort());
  });
  it('finds none in a manifest with no scripts, and says so when the file is not JSON', () => {
    expect(installHooks('{"name":"x"}')).toEqual({ ok: true, value: new Map() });
    expect(installHooks('{nope')).toEqual({ ok: false });
    expect(installHooks('[1]')).toEqual({ ok: false });
  });
});

describe('dependency names', () => {
  it('reads every dependency table of a package.json and a composer.json', () => {
    expect(names('package.json', '{"dependencies":{"a":"1"},"devDependencies":{"b":"1"},"optionalDependencies":{"c":"1"},"peerDependencies":{"d":"1"},"scripts":{"e":"x"}}')).toEqual(['a', 'b', 'c', 'd']);
    expect(names('app/composer.json', '{"require":{"php":">=8","x/y":"1"},"require-dev":{"z/w":"1"}}')).toEqual(['php', 'x/y', 'z/w']);
  });
  it('reads requirements files, ignoring comments and options', () => {
    expect(names('requirements-dev.txt', '# tools\n-r base.txt\nPytest==8\nrequests>=2 ; python_version>"3"\n\nblack\n')).toEqual(['black', 'pytest', 'requests']);
  });
  it('reads go.mod in both forms', () => {
    expect(names('go.mod', 'module m\n\ngo 1.22\n\nrequire a.example/x v1.0.0\n\nrequire (\n\tb.example/y v2.0.0 // indirect\n\tc.example/z v0.1.0\n)\n')).toEqual(['a.example/x', 'b.example/y', 'c.example/z']);
  });
  it('reads Cargo.toml tables, dev and build dependencies, targets and table form', () => {
    const toml = '[package]\nname = "p"\n\n[dependencies]\nserde = "1"\ntokio = { version = "1" }\n\n[dev-dependencies]\ncriterion = "0.5"\n\n[target.\'cfg(unix)\'.dependencies]\nlibc = "0.2"\n\n[dependencies.regex]\nversion = "1"\n';
    expect(names('Cargo.toml', toml)).toEqual(['criterion', 'libc', 'regex', 'serde', 'tokio']);
  });
  it('reads MSBuild project files, central package versions and packages.config', () => {
    expect(names('src/Web/Web.csproj', '<Project><ItemGroup><PackageReference Include="Newtonsoft.Json" Version="13" /><PackageReference Include="Serilog"><Version>3</Version></PackageReference></ItemGroup></Project>')).toEqual(['Newtonsoft.Json', 'Serilog']);
    expect(names('Directory.Packages.props', '<Project><ItemGroup><PackageVersion Include="xunit" Version="2" /></ItemGroup></Project>')).toEqual(['xunit']);
    expect(names('packages.config', '<packages><package id="NLog" version="5" /></packages>')).toEqual(['NLog']);
  });
  it('reports a manifest it cannot parse', () => {
    expect(dependencyNames('package.json', '{oops')).toEqual({ ok: false });
  });
  it('says which manifest formats it can read, which hold no dependencies, and which it cannot tell', () => {
    expect(['package.json', 'go.mod', 'Cargo.toml', 'a/b.csproj', 'requirements.txt', 'Directory.Packages.props'].map(dependencySupport)).toEqual(Array(6).fill('parsed'));
    expect(['.npmrc', 'global.json', 'NuGet.Config', 'Directory.Build.props'].map(dependencySupport)).toEqual(Array(4).fill('config-only'));
    expect(['pom.xml', 'build.gradle', 'Gemfile', 'pyproject.toml'].map(dependencySupport)).toEqual(Array(4).fill('unsupported'));
  });
});

// Token-shaped values are built here, not written out, so the repository's own secret scan has nothing to find.
const ghToken = (): string => `ghp_${'a1B2c3D4e5'.repeat(3)}`;

describe('secret-like lines', () => {
  it('finds a token-shaped value and a secret-named key with a literal value, naming the line and the key, never the value', () => {
    const text = `name: deploy\nenv:\n  DEPLOY_API_KEY: "sample-deploy-key-0123456789abcdef"\n  note: ${ghToken()}\n`;
    const found = scanAddedLines(text, undefined).findings;
    expect(found).toEqual([{ line: 3, what: 'DEPLOY_API_KEY' }, { line: 4, what: 'GitHub token' }]);
    expect(JSON.stringify(found)).not.toContain('sample-deploy-key');
    expect(JSON.stringify(found)).not.toContain(ghToken());
  });
  it('does not scan a line too long to scan, and says how many it skipped', () => {
    const long = `token: ${'a'.repeat(MAX_LINE + 10)}`;
    expect(scanAddedLines(`${long}\nname: x\n`, undefined)).toEqual({ findings: [], skipped: 1 });
  });
  it('ignores references to a secret held elsewhere, short values and flags', () => {
    const text = [
      'token: ${{ secrets.GITHUB_TOKEN }}', 'password: $(DB_PASSWORD)', 'api_key: <your key here>', 'secret: {{ vault.x }}', 'password: ""', 'token: abc', 'verify_token: true',
      'API_KEY=${API_KEY}', 'client_secret: env.CLIENT_SECRET', 'access_key: %ACCESS%',
    ].join('\n');
    expect(scanAddedLines(text, undefined)).toEqual({ findings: [], skipped: 0 });
  });
  it('looks only at lines the PR added', () => {
    const was = 'API_KEY: "sample-deploy-key-0123456789abcdef"\n';
    expect(scanAddedLines(`${was}name: x\n`, was).findings).toEqual([]);
    expect(scanAddedLines(`${was}PASSWORD: "another-literal-value-9876"\n`, was).findings).toEqual([{ line: 2, what: 'PASSWORD' }]);
  });
  it('stops after three findings in a file', () => {
    const text = Array.from({ length: 8 }, (_, i) => `SECRET_${i}: "literal-value-number-${i}-xxxxxx"`).join('\n');
    expect(scanAddedLines(text, undefined).findings).toHaveLength(3);
  });
});
