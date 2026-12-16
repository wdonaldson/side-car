import { main } from '../baseline.js';
import { resolveDataDir } from '../sections/service/data-dir.js';

process.exitCode = await main(
  process.argv.slice(2),
  { out: (t) => process.stdout.write(t), err: (t) => process.stderr.write(t) },
  { dataDir: resolveDataDir(process.env), today: () => new Date().toISOString().slice(0, 10) },
);
