import type { ChangedPath } from '@prdash/contracts';
import type { Blob, BlobFile, PrBlobs } from './blob-types.js';
import { fileKind, type FileKind } from './file-kind.js';
import { dependencyNames, dependencySupport, installHooks } from './manifests.js';
import { scanAddedLines } from './secrets.js';

// The content check (F17 T014, AC-F17-2.1, AC-F17-4.1): what a PR's changed files and the manifests, lockfiles and CI configuration
// among them say about it, as flags `{code, reason, file}` and the facts `content.*`. Pure: the paths and the blobs T013 read go in,
// nothing is fetched and no AI is asked. A flag is a reason to look, not a verdict, and a PR with none is not "clean": the check
// only reads those files.
//
// Never false: a flag or fact that depends on a blob that could not be read, or on a format the check cannot read, is `unknown`.
// A flag found is still listed (it is true), but `complete` says nothing may have been missed, and the facts that need it read unknown.

export type FlagCode = 'install-script' | 'lockfile-without-manifest' | 'binary' | 'generated' | 'ci-config' | 'secret-like';
export const FLAG_CODES: readonly FlagCode[] = ['install-script', 'lockfile-without-manifest', 'binary', 'generated', 'ci-config', 'secret-like'];

export interface ContentFlag {
  code: FlagCode;
  /** One line for the user. Names files, hooks and keys, never a value or any text of the PR. */
  reason: string;
  file: string;
}

export type Known<T> = T | 'unknown';

export interface ContentCheck {
  /** Every flag found, in a stable order. */
  flags: ContentFlag[];
  /** Nothing the check looks for can have been missed: every blob it needed was read and parsed. */
  complete: boolean;
  newInstallScripts: Known<boolean>;
  newDependencies: Known<number>;
  ciConfigChanged: boolean;
  /** The codes of the flags, sorted; `unknown` when the check is not complete. */
  codes: Known<FlagCode[]>;
}

const base = (path: string): string => path.replace(/\\/g, '/').split('/').pop()?.toLowerCase() ?? '';
const text = (b: Blob): string | undefined => (b.state === 'text' ? b.text : undefined);
const isUnknown = (b: Blob): boolean => b.state === 'unknown';

/** What a CI configuration change does that matters: lines the PR added, named by what they do. Never quotes the line. */
function ciDetails(head: string, before: string | undefined): string[] {
  const had = new Set((before ?? '').split('\n').map((l) => l.trim()));
  const added = head.split('\n').map((l) => l.trim()).filter((l) => l !== '' && !had.has(l));
  const out: string[] = [];
  if (added.some((l) => /\bpull_request_target\b/.test(l))) out.push('pull_request_target trigger added');
  if (added.some((l) => /\bwrite-all\b/.test(l) || /^[\w-]+:\s*write\s*$/.test(l))) out.push('write permission added');
  if (added.some((l) => /\b(?:curl|wget)\b[^|\n]*\|\s*(?:ba|z)?sh\b/.test(l))) out.push('a download is piped into a shell');
  if (added.some((l) => /^-?\s*group:\s*\S/.test(l))) out.push('a variable group added');
  return out;
}

export function checkContent(files: readonly ChangedPath[], blobs: PrBlobs): ContentCheck {
  const flags: ContentFlag[] = [];
  const flag = (code: FlagCode, reason: string, file: string): void => void flags.push({ code, reason, file });
  const blobOf = new Map<string, BlobFile>(blobs.files.map((f) => [f.path, f]));
  const kinds = files.map((f) => ({ f, kind: fileKind(f.path) as FileKind }));

  // Paths alone.
  const live = kinds.filter((k) => k.f.status !== 'removed');
  for (const { f, kind } of live) {
    if (kind === 'binary' && f.status === 'added') flag('binary', 'A binary file is added.', f.path);
    if (kind === 'generated') flag('generated', 'Generated or vendored code changes.', f.path);
    if (kind === 'install-script') flag('install-script', 'An install script is added or changed.', f.path);
  }
  const manifestChanged = kinds.some((k) => k.kind === 'manifest');
  if (!manifestChanged) for (const { f, kind } of live) if (kind === 'lockfile') flag('lockfile-without-manifest', 'A lockfile changes and no manifest does.', f.path);

  // The blobs the checks below need: manifests and CI configuration. A lockfile's blob is not used by any check.
  const needed = blobs.files.filter((b) => b.kind !== 'lockfile');
  let readable = !needed.some((b) => isUnknown(b.head) || isUnknown(b.base));
  let parsedInstall = true;
  let depsKnown = true;
  let newDependencies = 0;
  let hookFound = false;
  let unscanned = false;

  for (const b of needed) {
    const head = text(b.head);
    const before = text(b.base);
    if (b.kind === 'ci-config') {
      const detail = head === undefined ? [] : ciDetails(head, before);
      flag('ci-config', detail.length === 0 ? 'CI configuration changes.' : `CI configuration changes: ${detail.join('; ')}.`, b.path);
    }
    if (head !== undefined) {
      const scan = scanAddedLines(head, before);
      for (const s of scan.findings) flag('secret-like', `A secret-like value is added (${s.what}, line ${s.line}).`, b.path);
      // A line too long to scan was not looked at: the answer is not "no secret" but unknown.
      if (scan.skipped > 0) unscanned = true;
    }
    if (b.kind !== 'manifest' || b.status === 'removed') continue;

    if (base(b.path) === 'package.json') {
      if (head === undefined) { parsedInstall = false; depsKnown = false; continue; }
      const now = installHooks(head);
      const was = before === undefined ? { ok: true as const, value: new Map<string, string>() } : installHooks(before);
      if (!now.ok || !was.ok) { parsedInstall = false; depsKnown = false; continue; }
      for (const [hook, cmd] of now.value) {
        const prior = was.value.get(hook);
        if (prior === cmd) continue;
        hookFound = true;
        flag('install-script', `The "${hook}" script is ${prior === undefined ? 'added' : 'changed'}.`, b.path);
      }
    }

    const support = dependencySupport(b.path);
    if (support === 'unsupported') depsKnown = false;
    if (support !== 'parsed') continue;
    if (head === undefined || isUnknown(b.base)) { depsKnown = false; continue; }
    const now = dependencyNames(b.path, head);
    const was = before === undefined ? { ok: true as const, value: new Set<string>() } : dependencyNames(b.path, before);
    if (!now.ok || !was.ok) { depsKnown = false; continue; }
    for (const n of now.value) if (!was.value.has(n)) newDependencies += 1;
  }
  // A manifest or CI file the PR changes that is not in the blobs at all cannot be judged either.
  for (const { f, kind } of kinds) if ((kind === 'manifest' || kind === 'ci-config') && f.status !== 'removed' && !blobOf.has(f.path)) readable = false;

  const complete = readable && parsedInstall && !unscanned;
  flags.sort((a, b) => FLAG_CODES.indexOf(a.code) - FLAG_CODES.indexOf(b.code) || a.file.localeCompare(b.file) || a.reason.localeCompare(b.reason));
  const installFlagged = flags.some((x) => x.code === 'install-script') || hookFound;
  return {
    flags,
    complete,
    newInstallScripts: installFlagged ? true : complete ? false : 'unknown',
    newDependencies: readable && depsKnown ? newDependencies : 'unknown',
    ciConfigChanged: kinds.some((k) => k.kind === 'ci-config'),
    codes: complete ? [...new Set(flags.map((x) => x.code))].sort((a, b) => FLAG_CODES.indexOf(a) - FLAG_CODES.indexOf(b)) : 'unknown',
  };
}
