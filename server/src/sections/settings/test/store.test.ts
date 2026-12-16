import { describe, expect, it } from 'vitest';
import { createSqliteSettingsStore, MIGRATIONS, openMemoryStorage } from '../../storage/index.js';
import { createMemorySettingsStore } from '../adapters/memory-store.js';
import { SETTING_OVERRIDE_SCHEMA } from '../domain/store.js';
import { settingsStoreSuite } from './store-suite.js';

// One behaviour suite, over the in-memory store and the SQLite adapter (AC-F00-5.2: a setting has one stored source).
settingsStoreSuite('in memory', createMemorySettingsStore);
settingsStoreSuite('SQLite', () => createSqliteSettingsStore(openMemoryStorage()));

describe('the table the SQLite adapter implements', () => {
  it('is the settings section’s own SETTING_OVERRIDE_SCHEMA, as migration 4', () => {
    expect(MIGRATIONS.find((x) => x.version === 4)).toMatchObject({ section: 'settings', up: SETTING_OVERRIDE_SCHEMA });
  });
});
