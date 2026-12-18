import { connectors, engines } from '../../registrations.js';
import { resolveDataDir } from '../../sections/service/data-dir.js';
import { MIGRATIONS } from '../../sections/storage/index.js';
import { APP_VERSION } from '../../version.js';
import type { DevContribution } from './context.js';

// The development server has no database, so About and Settings show a fixture: the schema this build knows, current,
// with its latest migrations as applied a few days ago. The real service reads them from the database file.
const DAY = 86_400_000;
const database = () => ({
  version: MIGRATIONS.length,
  known: MIGRATIONS.length,
  state: 'current' as const,
  lastOpenedBy: APP_VERSION,
  migrations: MIGRATIONS.slice(-3).reverse().map((m, i) => ({ version: m.version, section: m.section, appliedAt: Date.now() - (i + 1) * DAY, appVersion: APP_VERSION })),
});

export const aboutDev: DevContribution = ({ env }) => ({ about: { dataDir: resolveDataDir(env), sources: connectors.list(), engines: engines.list(), database } });
