import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { buildRelease } from '../sections/service/release.js';

// `npm run release` (ADR-0020): the versioned tarball in dist/release. Build the web first (the npm script does).
const repoRoot = fileURLToPath(new URL('../../../', import.meta.url));
try {
  const r = await buildRelease({ repoRoot, webDist: join(repoRoot, 'web', 'dist'), outDir: join(repoRoot, 'dist', 'release') });
  process.stdout.write(`prdash ${r.version}: ${r.tarball}\n${r.files.length} files. Install it with \`npm install -g ${r.tarball}\`, then run \`prdash start\`.\n`);
} catch (e) {
  process.stderr.write(`${e instanceof Error ? e.message : String(e)}\n`);
  process.exit(1);
}
