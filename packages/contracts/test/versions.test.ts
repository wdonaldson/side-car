import { describe, expect, it } from 'vitest';
import * as contracts from '../src/index.js';

const SEMVER = /^\d+\.\d+\.\d+$/;

/** One entry per contract file (ADR-0013): the constants each exports. */
const VERSIONS = {
  actions: ['ACTIONS_CONTRACT_VERSION'],
  activity: ['ACTIVITY_CONTRACT_VERSION'],
  'activity-store': ['ACTIVITY_STORE_CONTRACT_VERSION'],
  'background-gate': ['BACKGROUND_GATE_CONTRACT_VERSION'],
  'change-events': ['CHANGE_EVENTS_CONTRACT_VERSION'],
  'cost-ledger-store': ['COST_LEDGER_STORE_CONTRACT_VERSION'],
  criteria: ['CRITERIA_SCHEMA_VERSION', 'FACT_CATALOG_VERSION'],
  'credential-store': ['CREDENTIAL_STORE_CONTRACT_VERSION'],
  'criteria-history-store': ['CRITERIA_HISTORY_STORE_CONTRACT_VERSION'],
  'focus-state-store': ['FOCUS_STATE_STORE_CONTRACT_VERSION'],
  'directory-store': ['DIRECTORY_STORE_CONTRACT_VERSION'],
  'history-store': ['HISTORY_STORE_CONTRACT_VERSION'],
  'search-index': ['SEARCH_INDEX_CONTRACT_VERSION'],
  extension: ['EXTENSION_CONTRACT_VERSION'],
  'job-queue': ['JOB_QUEUE_CONTRACT_VERSION'],
  logger: ['LOGGER_CONTRACT_VERSION'],
  'notification-channel': ['NOTIFICATION_CHANNEL_CONTRACT_VERSION'],
  'ranking-and-focus': ['RANKING_SIGNAL_CONTRACT_VERSION', 'FOCUS_REASON_CONTRACT_VERSION'],
  'review-engine': ['REVIEW_ENGINE_CONTRACT_VERSION'],
  settings: ['SETTINGS_CONTRACT_VERSION'],
  'settings-store': ['SETTINGS_STORE_CONTRACT_VERSION'],
  'source-connector': ['SOURCE_CONNECTOR_CONTRACT_VERSION'],
  storage: ['STORAGE_CONTRACT_VERSION'],
  'sync-store': ['SYNC_STORE_CONTRACT_VERSION'],
  'theme-pack': ['THEME_PACK_SCHEMA_VERSION'],
} as const;

describe('@prdash/contracts barrel', () => {
  for (const [contract, names] of Object.entries(VERSIONS)) {
    it(`exports a semver version for ${contract}`, () => {
      for (const name of names) {
        expect((contracts as Record<string, unknown>)[name], name).toMatch(SEMVER);
      }
    });
  }

  it('exports no version constant this test does not know about', () => {
    const known = new Set<string>(Object.values(VERSIONS).flat());
    const exported = Object.keys(contracts).filter((k) => /_VERSION$/.test(k));
    expect(exported.filter((k) => !known.has(k))).toEqual([]);
  });
});
