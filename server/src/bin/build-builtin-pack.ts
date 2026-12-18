/**
 * build:builtin and check:builtin (F00 T088, ADR-0025). The built-in criteria are one file per criterion in `packs/builtin/`; this assembles
 * them into the published pack, `packs/builtin.json` (git ignores it; the release writes the same into the package).
 *
 *   tsx server/src/bin/build-builtin-pack.ts            write packs/builtin.json
 *   tsx server/src/bin/build-builtin-pack.ts --check    assemble and validate in memory (names, ids, the pack schema, every fact and operator); fail with every reason
 */
import { writeFileSync } from 'node:fs';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { loadBuiltinPack, readBuiltinPack } from '../sections/criteria/index.js';

export const BUILTIN_FILE = fileURLToPath(new URL('../../../packs/builtin.json', import.meta.url));

function main(argv: string[]): number {
  try {
    const pack = readBuiltinPack(BUILTIN_FILE);
    loadBuiltinPack(BUILTIN_FILE);
    if (argv.includes('--check')) {
      process.stdout.write(`check:builtin: packs/builtin/ is a valid pack of ${pack.criteria.length} criteria.\n`);
      return 0;
    }
    writeFileSync(BUILTIN_FILE, `${JSON.stringify(pack, null, 2)}\n`);
    process.stdout.write(`build:builtin: wrote packs/builtin.json (${pack.criteria.length} criteria)\n`);
    return 0;
  } catch (error) {
    process.stderr.write(`${argv.includes('--check') ? 'check:builtin' : 'build:builtin'} failed: ${(error as Error).message}\n`);
    return 1;
  }
}

if (process.argv[1] !== undefined && import.meta.url === pathToFileURL(process.argv[1]).href) process.exitCode = main(process.argv.slice(2));
