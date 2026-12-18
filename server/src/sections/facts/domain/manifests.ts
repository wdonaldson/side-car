// What the content check reads out of the manifests it was given (F17 T014, AC-F17-4.1): the install hooks of a package manifest and
// the dependency names of the manifests whose format is known. Pure text in, names out. A format not listed here is `unsupported`:
// the check says "unknown" for it rather than guess, so a dependency added to a pom.xml is never counted as none.

/**
 * The npm lifecycle scripts that run on a plain `npm install` of a checkout: the install hooks, and the prepare and prepublish ones
 * that npm also runs there (before the dependencies, after them, and on a local install).
 */
export const INSTALL_HOOKS: readonly string[] = ['preinstall', 'install', 'postinstall', 'prepublish', 'preprepare', 'prepare', 'postprepare'];

const base = (path: string): string => path.replace(/\\/g, '/').split('/').pop()?.toLowerCase() ?? '';

export type DependencySupport = 'parsed' | 'config-only' | 'unsupported';

const CONFIG_ONLY = new Set([
  '.npmrc', '.yarnrc', '.yarnrc.yml', '.pnpmfile.cjs', 'pnpm-workspace.yaml', 'nuget.config', 'global.json', 'tox.ini', 'directory.build.props', 'directory.build.targets',
  'go.work', 'cabal.project', 'environment.yml',
]);
const MSBUILD = /\.(csproj|fsproj|vbproj)$/;

/** Whether a manifest's dependencies can be read, hold none, or cannot be told. */
export function dependencySupport(path: string): DependencySupport {
  const name = base(path);
  if (name === 'package.json' || name === 'composer.json' || name === 'go.mod' || name === 'cargo.toml' || name === 'packages.config' || name === 'directory.packages.props') return 'parsed';
  if (MSBUILD.test(name) || /^requirements([._-][\w.-]*)?\.txt$/.test(name)) return 'parsed';
  return CONFIG_ONLY.has(name) ? 'config-only' : 'unsupported';
}

export type Parsed<T> = { ok: true; value: T } | { ok: false };
const fail = { ok: false } as const;

function json(text: string): Record<string, unknown> | undefined {
  try {
    const v: unknown = JSON.parse(text);
    return typeof v === 'object' && v !== null && !Array.isArray(v) ? (v as Record<string, unknown>) : undefined;
  } catch {
    return undefined;
  }
}
const keysOf = (v: unknown): string[] => (typeof v === 'object' && v !== null && !Array.isArray(v) ? Object.keys(v) : []);

/** The install hooks a `package.json` defines, with their commands (kept only to tell "changed" from "same"). */
export function installHooks(text: string): Parsed<Map<string, string>> {
  const doc = json(text);
  if (doc === undefined) return fail;
  const scripts = doc['scripts'];
  const out = new Map<string, string>();
  if (typeof scripts === 'object' && scripts !== null) {
    for (const hook of INSTALL_HOOKS) {
      const cmd = (scripts as Record<string, unknown>)[hook];
      if (typeof cmd === 'string') out.set(hook, cmd);
    }
  }
  return { ok: true, value: out };
}

/**
 * The name in a TOML table header (`[dependencies.serde]`, `[[bin]]`), or undefined when the line is not one. Read by hand, not by a pattern
 * like `^\[+\s*([^\]]+?)\s*\]+$`: that backtracks on a long line of `[`, and a manifest is hostile text (a PR's files are chosen by its author).
 */
function tableHeader(line: string): string | undefined {
  if (!line.startsWith('[') || !line.endsWith(']')) return undefined;
  let start = 0;
  while (line[start] === '[') start += 1;
  let end = line.length;
  while (end > start && line[end - 1] === ']') end -= 1;
  const name = line.slice(start, end).trim();
  return name === '' || name.includes(']') ? undefined : name;
}

/** The dependency names a manifest of a parsed format lists. */
export function dependencyNames(path: string, text: string): Parsed<Set<string>> {
  const name = base(path);
  const out = new Set<string>();
  if (name === 'package.json') {
    const doc = json(text);
    if (doc === undefined) return fail;
    for (const k of ['dependencies', 'devDependencies', 'optionalDependencies', 'peerDependencies']) for (const n of keysOf(doc[k])) out.add(n);
  } else if (name === 'composer.json') {
    const doc = json(text);
    if (doc === undefined) return fail;
    for (const k of ['require', 'require-dev']) for (const n of keysOf(doc[k])) out.add(n);
  } else if (/^requirements([._-][\w.-]*)?\.txt$/.test(name)) {
    for (const raw of text.split('\n')) {
      const line = raw.trim();
      if (line === '' || line.startsWith('#') || line.startsWith('-')) continue;
      const m = /^([A-Za-z0-9][A-Za-z0-9._-]*)/.exec(line);
      if (m?.[1] !== undefined) out.add(m[1].toLowerCase());
    }
  } else if (name === 'go.mod') {
    let inBlock = false;
    for (const raw of text.split('\n')) {
      const line = raw.replace(/\/\/.*$/, '').trim();
      if (line === '') continue;
      if (/^require\s*\($/.test(line)) { inBlock = true; continue; }
      if (inBlock && line === ')') { inBlock = false; continue; }
      const m = inBlock ? /^(\S+)\s+v/.exec(line) : /^require\s+(\S+)\s+v/.exec(line);
      if (m?.[1] !== undefined) out.add(m[1]);
    }
  } else if (name === 'cargo.toml') {
    let section = '';
    for (const raw of text.split('\n')) {
      const line = raw.replace(/#.*$/, '').trim();
      if (line === '') continue;
      const header = tableHeader(line);
      if (header !== undefined) {
        section = header;
        const table = /(?:^|\.)(?:dev-|build-)?dependencies\.([\w-]+)$/.exec(section);
        if (table?.[1] !== undefined) out.add(table[1]);
        continue;
      }
      if (/(?:^|\.)(?:dev-|build-)?dependencies$/.test(section)) {
        const m = /^([\w-]+)(?:\.[\w-]+)?\s*=/.exec(line);
        if (m?.[1] !== undefined) out.add(m[1]);
      }
    }
  } else if (name === 'packages.config') {
    for (const m of text.matchAll(/<package\s[^>]*?\bid\s*=\s*"([^"]+)"/gi)) if (m[1] !== undefined) out.add(m[1]);
  } else {
    // MSBuild projects and Directory.Packages.props.
    for (const m of text.matchAll(/<Package(?:Reference|Version)\s[^>]*?\bInclude\s*=\s*"([^"]+)"/gi)) if (m[1] !== undefined) out.add(m[1]);
  }
  return { ok: true, value: out };
}
