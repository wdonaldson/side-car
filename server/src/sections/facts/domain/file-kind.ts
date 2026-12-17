// What a changed file is, from its path alone (F17 T012, AC-F17-2.1). The `file.kind` fact. Pure: no file is read, no PR text is
// looked at, no AI is asked. The kinds are the ones the catalogue lists. The order of the rules is the safety of the result: a
// file that changes what runs (a CI workflow, an install script, a lockfile, a manifest) is named for that before it is called a
// test or a doc, so a rule such as "only docs and tests" can never be satisfied by a file that changes the build.
//
// Both platforms hand over repository-relative paths; a leading slash (Azure DevOps item paths) and backslashes are tolerated.
// Matching is case-insensitive: an Azure DevOps repository is, and no real repository holds two files that differ only in case.

export type FileKind = 'source' | 'test' | 'docs' | 'generated' | 'lockfile' | 'manifest' | 'ci-config' | 'install-script' | 'binary' | 'migration';

export const FILE_KINDS: readonly FileKind[] = ['source', 'test', 'docs', 'generated', 'lockfile', 'manifest', 'ci-config', 'install-script', 'binary', 'migration'];

const set = (...xs: string[]): ReadonlySet<string> => new Set(xs);

const LOCKFILES = set(
  'package-lock.json', 'npm-shrinkwrap.json', 'yarn.lock', 'pnpm-lock.yaml', 'bun.lock', 'bun.lockb', 'cargo.lock', 'poetry.lock', 'pipfile.lock', 'uv.lock',
  'pdm.lock', 'gemfile.lock', 'composer.lock', 'go.sum', 'packages.lock.json', 'paket.lock', 'gradle.lockfile', 'mix.lock', 'pubspec.lock', 'podfile.lock',
  'package.resolved', 'flake.lock', 'conan.lock', 'cabal.project.freeze', 'deno.lock',
);

const MANIFESTS = set(
  'package.json', 'pyproject.toml', 'setup.cfg', 'pipfile', 'cargo.toml', 'go.mod', 'go.work', 'gemfile', 'composer.json', 'pom.xml', 'build.gradle', 'build.gradle.kts',
  'settings.gradle', 'settings.gradle.kts', 'directory.packages.props', 'directory.build.props', 'directory.build.targets', 'packages.config', 'nuget.config', 'mix.exs',
  'pubspec.yaml', 'package.swift', 'podfile', 'deno.json', 'deno.jsonc', 'environment.yml', 'conanfile.txt', 'conanfile.py', 'build.sbt', 'project.clj', 'cabal.project',
  'global.json', '.npmrc', '.yarnrc', '.yarnrc.yml', '.pnpmfile.cjs', 'pnpm-workspace.yaml', 'tox.ini', 'requirements.in',
);
const MANIFEST_EXTENSIONS = set('csproj', 'fsproj', 'vbproj', 'nuspec', 'gemspec', 'podspec', 'cabal');

const BINARY_EXTENSIONS = set(
  'png', 'jpg', 'jpeg', 'gif', 'ico', 'icns', 'webp', 'bmp', 'tif', 'tiff', 'psd', 'sketch', 'fig', 'pdf', 'zip', 'gz', 'tgz', 'bz2', 'xz', 'tar', '7z', 'rar', 'jar', 'war', 'ear',
  'dll', 'exe', 'so', 'dylib', 'lib', 'a', 'o', 'obj', 'class', 'pyc', 'pyd', 'wasm', 'bin', 'dat', 'woff', 'woff2', 'ttf', 'otf', 'eot', 'mp3', 'mp4', 'mov', 'avi', 'wav',
  'ogg', 'webm', 'db', 'sqlite', 'sqlite3', 'nupkg', 'whl', 'apk', 'ipa', 'dmg', 'iso', 'pfx', 'p12', 'jks', 'keystore', 'msi', 'deb', 'rpm',
);

const INSTALL_SCRIPT_EXTENSIONS = set('sh', 'bash', 'zsh', 'js', 'cjs', 'mjs', 'ts', 'ps1', 'bat', 'cmd', 'py', 'rb', 'pl');
const INSTALL_SCRIPT_NAMES = set('setup.py', 'binding.gyp', 'configure', 'configure.ac', 'makefile.pl');

/** Directories whose content nobody wrote by hand in this repository: built output, dependencies, vendored code. */
const GENERATED_DIRS = set('node_modules', 'vendor', 'third_party', 'third-party', 'dist', '__generated__', 'generated', '.next', '.nuxt', 'coverage', 'bower_components', '.yarn');
const GENERATED_SUFFIXES = ['.generated.', '.g.cs', '.g.i.cs', '.designer.cs', '.pb.go', '_pb2.py', '_pb2_grpc.py', '.pb.cc', '.pb.h', '.min.js', '.min.css', '.min.mjs', '.js.map', '.css.map', '.bundle.js'];

const TEST_DIRS = set('test', 'tests', '__tests__', 'spec', 'specs', 'e2e', '__mocks__', 'testdata', 'test-data', 'fixtures', '__fixtures__', '__snapshots__', 'cypress', 'playwright');
const TEST_NAME = [/\.(test|spec|tests|specs)\.[a-z0-9]+$/, /(^|[_-])test\.[a-z0-9]+$/, /^test[_-].+\.[a-z0-9]+$/, /[_-]spec\.(rb|scala|swift)$/, /\.snap$/, /_test\.(go|py|rb|exs?|dart|rs|cpp|cc|c)$/];
// The .NET, Java, Kotlin and Swift conventions (`OrdersTests.cs`, `OrderServiceTest.java`, `UserSpec.scala`) mark the word with a capital
// letter, so they are matched on the name as written. `Latest.cs`, `Contest.java` and `inspec.rb` end in the same letters and are source.
// A name written wholly in lower or upper case is not recognised as a test and falls to `source`: the more scrutinised kind.
const TEST_NAME_CASED = [/Tests?\.(cs|java|kt|scala|swift|vb|fs)$/, /Specs?\.(rb|scala|swift)$/];

const DOC_DIRS = set('docs', 'doc', 'documentation', 'wiki');
const DOC_EXTENSIONS = set('md', 'mdx', 'markdown', 'rst', 'adoc', 'asciidoc', 'rdoc');
// A documentation name counts as docs with no extension or a text one. `security.ts`, `history.go`, `changes.py` and `notice.js` are code.
const DOC_NAMES = /^(readme|license|licence|copying|notice|authors|contributors|changelog|changes|history|contributing|code_of_conduct|security|maintainers)(\.(md|mdx|markdown|rst|adoc|asciidoc|rdoc|txt|text))?$/;

const stripExtension = (name: string): { stem: string; ext: string } => {
  const dot = name.lastIndexOf('.');
  return dot <= 0 ? { stem: name, ext: '' } : { stem: name.slice(0, dot), ext: name.slice(dot + 1) };
};

function isCiConfig(segments: readonly string[], name: string): boolean {
  const [first = '', second = ''] = segments;
  if (first === '.github' && (second === 'workflows' || second === 'actions')) return true;
  if (segments.length === 1 && first === '.github' && /^(dependabot\.ya?ml|renovate\.json5?)$/.test(name)) return true;
  if (['.azuredevops', '.azure-pipelines', '.pipelines', '.circleci', '.buildkite', '.gitlab', '.drone'].includes(first)) return true;
  if (segments.length === 0 && (/^azure-pipelines(\..+)?\.ya?ml$/.test(name) || ['.gitlab-ci.yml', '.travis.yml', 'jenkinsfile', 'appveyor.yml', '.drone.yml', 'bitbucket-pipelines.yml', 'cloudbuild.yaml', 'cloudbuild.yml', 'buildkite.yml'].includes(name))) return true;
  return /(^|[._-])azure-pipelines([._-].*)?\.ya?ml$/.test(name) || name === 'jenkinsfile';
}

function isInstallScript(name: string): boolean {
  if (INSTALL_SCRIPT_NAMES.has(name)) return true;
  const { stem, ext } = stripExtension(name);
  return INSTALL_SCRIPT_EXTENSIONS.has(ext) && /^(pre|post)?install$/.test(stem);
}

const isMigration = (segments: readonly string[]): boolean => {
  for (let i = 0; i < segments.length; i += 1) {
    const s = segments[i];
    if (s === 'migrations' || s === 'migration') return true;
    if (s === 'db' && segments[i + 1] === 'migrate') return true;
    if (s === 'alembic' && segments[i + 1] === 'versions') return true;
  }
  return false;
};

/** The kind of one changed file. Unrecognised paths are `source`: the most scrutinised kind is the default. */
export function fileKind(path: string): FileKind {
  const written = path.replace(/\\/g, '/').replace(/^\/+/, '').split('/').filter((s) => s !== '');
  const parts = written.map((s) => s.toLowerCase());
  const name = parts.at(-1) ?? '';
  const writtenName = written.at(-1) ?? '';
  const dirs = parts.slice(0, -1);
  const { ext } = stripExtension(name);

  if (isCiConfig(dirs, name)) return 'ci-config';
  if (dirs.some((d) => GENERATED_DIRS.has(d))) return 'generated';
  if (isInstallScript(name)) return 'install-script';
  if (LOCKFILES.has(name)) return 'lockfile';
  if (MANIFESTS.has(name) || MANIFEST_EXTENSIONS.has(ext) || /^requirements([._-][\w.-]*)?\.txt$/.test(name)) return 'manifest';
  if (BINARY_EXTENSIONS.has(ext)) return 'binary';
  if (isMigration(dirs)) return 'migration';
  if (GENERATED_SUFFIXES.some((s) => name.includes(s) || name.endsWith(s))) return 'generated';
  if (dirs.some((d) => TEST_DIRS.has(d)) || TEST_NAME.some((re) => re.test(name)) || TEST_NAME_CASED.some((re) => re.test(writtenName))) return 'test';
  if (dirs.some((d) => DOC_DIRS.has(d)) || DOC_EXTENSIONS.has(ext) || DOC_NAMES.test(name)) return 'docs';
  return 'source';
}
