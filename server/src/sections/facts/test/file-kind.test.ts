import { describe, expect, it } from 'vitest';
import { FACT_CATALOGUE } from '../../criteria/index.js';
import { FILE_KINDS, fileKind, type FileKind } from '../domain/file-kind.js';

// F17 T012 (AC-F17-2.1): what a changed file is, from its path. The rows are real layouts of both platforms: repository-relative
// paths as GitHub gives them, and the rooted, mixed-case paths Azure DevOps shows for .NET and pipeline repositories.

const GITHUB: [string, FileKind][] = [
  ['src/app/queue.ts', 'source'], ['server/src/index.js', 'source'], ['lib/foo.rb', 'source'], ['cmd/api/main.go', 'source'], ['Makefile', 'source'], ['src/styles/app.css', 'source'],
  ['assets/logo.svg', 'source'], ['CMakeLists.txt', 'source'], ['scripts/build.sh', 'source'], ['Dockerfile', 'source'], ['.github/CODEOWNERS', 'source'],
  ['src/queue.test.ts', 'test'], ['src/queue.spec.tsx', 'test'], ['test/helpers.ts', 'test'], ['tests/unit/a.py', 'test'], ['e2e/queue.spec.ts', 'test'], ['pkg/foo_test.go', 'test'],
  ['tests/test_models.py', 'test'], ['src/__tests__/a.js', 'test'], ['src/__snapshots__/a.test.ts.snap', 'test'], ['spec/models/user_spec.rb', 'test'], ['web/test/fixtures/pr.json', 'test'],
  ['README.md', 'docs'], ['docs/adr/0001.md', 'docs'], ['CHANGELOG.md', 'docs'], ['LICENSE', 'docs'], ['docs/diagram.txt', 'docs'], ['guide/intro.rst', 'docs'], ['CONTRIBUTING.md', 'docs'],
  ['package-lock.json', 'lockfile'], ['web/yarn.lock', 'lockfile'], ['pnpm-lock.yaml', 'lockfile'], ['Cargo.lock', 'lockfile'], ['go.sum', 'lockfile'], ['poetry.lock', 'lockfile'], ['Gemfile.lock', 'lockfile'],
  ['package.json', 'manifest'], ['packages/ui/package.json', 'manifest'], ['pyproject.toml', 'manifest'], ['requirements.txt', 'manifest'], ['requirements-dev.txt', 'manifest'], ['Cargo.toml', 'manifest'],
  ['go.mod', 'manifest'], ['pom.xml', 'manifest'], ['build.gradle.kts', 'manifest'], ['Gemfile', 'manifest'], ['.npmrc', 'manifest'],
  ['.github/workflows/ci.yml', 'ci-config'], ['.github/workflows/release.yaml', 'ci-config'], ['.github/actions/setup/action.yml', 'ci-config'], ['.github/dependabot.yml', 'ci-config'],
  ['.gitlab-ci.yml', 'ci-config'], ['.circleci/config.yml', 'ci-config'], ['Jenkinsfile', 'ci-config'],
  ['scripts/postinstall.js', 'install-script'], ['preinstall.sh', 'install-script'], ['tools/install.ps1', 'install-script'], ['setup.py', 'install-script'], ['binding.gyp', 'install-script'],
  ['assets/logo.png', 'binary'], ['docs/spec.pdf', 'binary'], ['libs/native.dll', 'binary'], ['fonts/inter.woff2', 'binary'], ['release/app.zip', 'binary'], ['build/app.exe', 'binary'],
  ['migrations/0001_init.sql', 'migration'], ['db/migrate/20240101_add_users.rb', 'migration'], ['alembic/versions/ab12_users.py', 'migration'], ['server/src/storage/migrations/index.ts', 'migration'],
  ['prisma/migrations/20240101_init/migration.sql', 'migration'],
  ['node_modules/left-pad/index.js', 'generated'], ['vendor/github.com/x/y/z.go', 'generated'], ['dist/app.js', 'generated'], ['web/dist/index.html', 'generated'], ['src/api.generated.ts', 'generated'],
  ['proto/api.pb.go', 'generated'], ['app/bundle.min.js', 'generated'], ['third_party/lib/a.c', 'generated'], ['src/__generated__/types.ts', 'generated'],
];

const ADO: [string, FileKind][] = [
  ['/src/Contoso.Web/Contoso.Web.csproj', 'manifest'], ['/Directory.Packages.props', 'manifest'], ['/src/Contoso.Web/packages.config', 'manifest'], ['/NuGet.config', 'manifest'],
  ['/src/Contoso.Web/Controllers/OrdersController.cs', 'source'], ['/src/Contoso.Web/Program.cs', 'source'], ['/src/Contoso.Web/Views/Home/Index.cshtml', 'source'], ['/Contoso.sln', 'source'],
  ['/tests/Contoso.Web.Tests/OrdersTests.cs', 'test'], ['/test/Contoso.Api.Tests/UnitTest1.cs', 'test'], ['/src/Contoso.Web/Services/OrderServiceTests.cs', 'test'], ['/src/Contoso.Web/Services/OrderServiceTest.java', 'test'],
  ['/azure-pipelines.yml', 'ci-config'], ['/pipelines/build.azure-pipelines.yml', 'ci-config'], ['/.azuredevops/pull_request_template.md', 'ci-config'], ['/.pipelines/deploy.yml', 'ci-config'],
  ['/src/Contoso.Data/Migrations/20240101120000_Init.cs', 'migration'], ['/src/Contoso.Data/Migrations/ContosoContextModelSnapshot.cs', 'migration'],
  ['/src/Contoso.Web/Views/Home/Index.Designer.cs', 'generated'], ['/src/Contoso.Web/Models/Order.g.cs', 'generated'], ['/src/Contoso.Web/wwwroot/lib/jquery.min.js', 'generated'],
  ['/docs/Readme.MD', 'docs'], ['/Docs/Architecture.md', 'docs'], ['/README.md', 'docs'],
  ['/src/Contoso.Web/bin/Contoso.Web.dll', 'binary'], ['/lib/Contoso.Core.dll', 'binary'], ['/packages/Newtonsoft.Json.13.0.1.nupkg', 'binary'],
  ['/src/Contoso.Web/packages.lock.json', 'lockfile'], ['\\src\\Contoso.Web\\packages.lock.json', 'lockfile'], ['/tools/Install.ps1', 'install-script'], ['/tools/chocolateyInstall.ps1', 'source'],
];

describe('fileKind, GitHub layouts', () => {
  it.each(GITHUB)('%s is %s', (path, kind) => expect(fileKind(path)).toBe(kind));
});

describe('fileKind, Azure DevOps layouts', () => {
  it.each(ADO)('%s is %s', (path, kind) => expect(fileKind(path)).toBe(kind));
});

describe('fileKind, the rules that keep a risky change from looking harmless', () => {
  it('names a file that changes what runs for that before it calls it a test or a doc', () => {
    expect(fileKind('docs/package.json')).toBe('manifest');
    expect(fileKind('tests/package-lock.json')).toBe('lockfile');
    expect(fileKind('test/scripts/postinstall.js')).toBe('install-script');
    expect(fileKind('docs/logo.png')).toBe('binary');
    expect(fileKind('docs/.github/workflows/x.yml')).toBe('docs');
    expect(fileKind('.github/workflows/tests.yml')).toBe('ci-config');
    expect(fileKind('docs/migrations/0001.md')).toBe('migration');
  });

  it('treats vendored or built output as generated even when it holds a manifest or a lockfile', () => {
    expect(fileKind('node_modules/x/package.json')).toBe('generated');
    expect(fileKind('vendor/composer.lock')).toBe('generated');
  });

  it('does not call ordinary code generated for living in a folder called build, out or bin', () => {
    for (const p of ['build/ci.js', 'out/report.ts', 'bin/cli.ts', 'obj/notes.ts']) expect(fileKind(p)).toBe('source');
  });

  it('is case-insensitive, ignores a leading slash and backslashes, and defaults to source', () => {
    expect(fileKind('PACKAGE.JSON')).toBe('manifest');
    expect(fileKind('/.GitHub/Workflows/CI.yml')).toBe('ci-config');
    expect(fileKind('src\\a\\B.test.ts')).toBe('test');
    expect(fileKind('')).toBe('source');
    expect(fileKind('/')).toBe('source');
    expect(fileKind('something/with.unknown.extension')).toBe('source');
  });

  it('does not call source code docs or tests for a name that only ends in the same letters (#603)', () => {
    for (const p of ['src/security.ts', 'lib/history.go', 'license.go', 'changes.py', 'src/notice.js', 'app/authors.rb', 'src/auth/Security.cs']) expect(fileKind(p), p).toBe('source');
    for (const p of ['src/Latest.cs', 'Contest.java', '/src/Interest.cs', 'lib/inspec.rb', 'src/Greatest.swift', 'Attest.kt', 'src/Manifest.scala', 'lib/respec.rb']) expect(fileKind(p), p).toBe('source');
  });

  it('still calls the conventional names docs and tests, with or without a text extension', () => {
    for (const p of ['SECURITY', 'SECURITY.md', 'LICENSE.txt', 'CHANGES.rst', 'History.markdown', 'NOTICE.text']) expect(fileKind(p), p).toBe('docs');
    for (const p of ['src/OrdersTests.cs', 'src/OrderTest.java', 'Test.kt', 'src/UserSpec.scala', 'spec/user_spec.rb', 'ui/Cell-Test.swift']) expect(fileKind(p), p).toBe('test');
  });

  it('always answers one of the kinds the catalogue lists', () => {
    const catalogued = FACT_CATALOGUE.find((f) => f.id === 'file.kind')?.enumValues ?? [];
    expect([...FILE_KINDS].sort()).toEqual([...catalogued].sort());
    for (const [p] of [...GITHUB, ...ADO]) expect(catalogued).toContain(fileKind(p));
  });

  it('uses every kind in the table, so a rule cannot be deleted without a test failing', () => {
    const seen = new Set([...GITHUB, ...ADO].map(([, k]) => k));
    for (const k of FILE_KINDS) expect(seen.has(k), k).toBe(true);
  });
});
