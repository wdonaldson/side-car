// Minimal reference implementations of the extension points that have no built-in yet, so each contract kit has something to
// pass (and so a reader sees the smallest correct implementation of each). Not for production: the real ones live in their
// sections. Fictional data throughout.

import { Type } from '@sinclair/typebox';
import { Value } from '@sinclair/typebox/value';
import type { CriteriaOperator, FactDefinition, FactProvider, SystemAlertSource } from '../../src/criteria.js';
import { EXTENSION_CONTRACT_VERSION } from '../../src/extension.js';
import type { NotificationChannel } from '../../src/notification-channel.js';
import { FOCUS_REASON_CONTRACT_VERSION, RANKING_SIGNAL_CONTRACT_VERSION, type FocusReason, type RankingSignal } from '../../src/ranking-and-focus.js';
import type { SettingDefinition, SettingsRegistry } from '../../src/settings.js';
import { NOTIFICATION_CHANNEL_CONTRACT_VERSION } from '../../src/notification-channel.js';
import { THEME_PACK_SCHEMA_VERSION, type PackValidation, type ThemePack } from '../../src/theme-pack.js';

const wait = (f: { get(k: string): unknown }): number => {
  const v = f.get('wait.hours');
  return typeof v === 'number' ? v : 0;
};

export const waitingSignal: RankingSignal = {
  id: 'waiting', contract: 'ranking-signal', contractVersion: RANKING_SIGNAL_CONTRACT_VERSION, usesAi: false,
  score: (s) => (wait(s) >= 24 ? { points: Math.min(40, Math.floor(wait(s) / 24) * 10), why: { text: 'Waiting more than a day.', data: { hours: wait(s) } } } : null),
};

export const aiRaiseSignal: RankingSignal = {
  id: 'ai-raise', contract: 'ranking-signal', contractVersion: RANKING_SIGNAL_CONTRACT_VERSION, usesAi: true,
  score: (s) => (s.get('ai.highestSeverity') === 'high' ? { points: 20, why: { text: 'Auto-review found a high-severity issue.' } } : null),
};

export const requestedReason: FocusReason = {
  id: 'requested', contract: 'focus-reason', contractVersion: FOCUS_REASON_CONTRACT_VERSION, order: 1, section: 'focus.requested',
  applies: (s) => (s.get('review.requestedOfMe') === true ? { why: { text: 'A review was requested of you.' }, card: 'Review requested' } : null),
};

export const inAppChannel: NotificationChannel = {
  id: 'in-app', contract: 'notification-channel', contractVersion: NOTIFICATION_CHANNEL_CONTRACT_VERSION, defaultOn: false, destinations: [],
  available: () => Promise.resolve({ ok: true, detail: 'always available' }),
  deliver: () => Promise.resolve({ delivered: true }),
};

export const webhookChannel: NotificationChannel = {
  id: 'webhook', contract: 'notification-channel', contractVersion: NOTIFICATION_CHANNEL_CONTRACT_VERSION, defaultOn: false,
  destinations: [{ host: 'hooks.example.test', purpose: 'post the daily digest' }],
  available: () => Promise.resolve({ ok: false, detail: 'no URL configured' }),
  deliver: () => Promise.resolve({ delivered: false, detail: 'no URL configured' }),
};

const WAIT_FACT: FactDefinition = {
  id: 'wait.hours', type: 'int', label: 'Hours waiting', description: 'Whole hours since the review was requested.', example: 30,
  origin: 'derived', stratum: 1, section: 'facts', viewerRelative: true, platforms: ['github', 'ado'],
};
const STATE_FACT: FactDefinition = {
  id: 'pr.state', type: 'enum', enumValues: ['open', 'merged', 'closed'], label: 'State', description: 'Whether the PR is open.', example: 'open',
  origin: 'platform', stratum: 0, section: 'facts', viewerRelative: false, platforms: ['github', 'ado'],
};

export const waitFacts: FactProvider = {
  id: 'wait-facts', contract: 'fact-provider', contractVersion: EXTENSION_CONTRACT_VERSION, facts: [WAIT_FACT, STATE_FACT],
  provide: (_pr, _principal, into) => {
    into.set('wait.hours', 30);
    into.set('pr.state', 'open');
    return Promise.resolve();
  },
};

export const lteOperator: CriteriaOperator = {
  id: 'lte', contract: 'criteria-operator', contractVersion: EXTENSION_CONTRACT_VERSION, op: 'lte', appliesTo: ['int', 'duration', 'ratio'],
  compile: (limit) => (v) => (typeof v === 'number' && typeof limit === 'number' ? v <= limit : 'unknown'),
  template: '{label} is at most {value}',
};

export const credentialAlerts: SystemAlertSource = {
  id: 'credential-expiry', contract: 'system-alert-source', contractVersion: EXTENSION_CONTRACT_VERSION,
  alerts: (now) => Promise.resolve([{ id: `cred-expiry-${now}`, urgency: 'today' as const, why: { text: 'The GitHub token expires tomorrow.' } }]),
};

export const sampleKeys: readonly SettingDefinition[] = [
  { key: 'sample.pollMinutes', schema: Type.Integer({ minimum: 1, maximum: 60 }), default: 5, minScope: 'source', globalOnly: false, combine: 'nearest', tab: 'Sources', since: '0.1.0' },
  { key: 'sample.tokenRef', schema: Type.String(), default: '', minScope: 'global', globalOnly: true, combine: 'nearest', tab: 'Sources', since: '0.1.0', secretRef: true },
];

/** The smallest registry that meets the contract: a duplicate or a default that breaks its schema throws. */
export function createFakeSettingsRegistry(): SettingsRegistry {
  const defs = new Map<string, SettingDefinition>();
  return {
    define: (def) => {
      if (defs.has(def.key)) throw new Error(`Setting "${def.key}" is already defined.`);
      if (!Value.Check(def.schema, def.default)) throw new Error(`The default of "${def.key}" does not satisfy its schema.`);
      defs.set(def.key, def);
    },
    get: (key) => defs.get(key),
    list: () => [...defs.values()],
  };
}

// Theme packs ---------------------------------------------------------------------------------------------------------------

export const LIGHT: ThemePack = {
  packSchemaVersion: THEME_PACK_SCHEMA_VERSION, id: 'light', name: 'Light', version: '1.0.0', base: 'light',
  tokens: { color: { bg: '#ffffff', surface: '#f6f8fa', text: '#1f2328', textMuted: '#57606a', border: '#d0d7de', accent: '#0969da', focusRing: '#0969da' } },
};
export const ACME: ThemePack = { ...LIGHT, id: 'acme', name: 'Acme', tokens: { color: { bg: '#ffffff', surface: '#f6f8fa', text: '#1f2328', textMuted: '#57606a', border: '#d0d7de', accent: '#7a1fa2', focusRing: '#7a1fa2' } }, brand: { productName: 'Acme Review' } };

const luminance = (hex: string): number => {
  const [r = 0, g = 0, b = 0] = [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16) / 255).map((c) => (c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4));
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
};
const ratio = (a: string, b: string): number => {
  const [hi, lo] = [luminance(a), luminance(b)].sort((x, y) => y - x);
  return ((hi ?? 0) + 0.05) / ((lo ?? 0) + 0.05);
};
const COLORS = ['bg', 'surface', 'text', 'textMuted', 'border', 'accent', 'focusRing'];

export function validateFakePack(pack: unknown): PackValidation {
  const errors: { path: string; message: string }[] = [];
  const p = (typeof pack === 'object' && pack !== null ? pack : {}) as Record<string, unknown>;
  for (const k of ['id', 'name', 'version']) if (typeof p[k] !== 'string' || p[k] === '') errors.push({ path: `/${k}`, message: 'must be a non-empty string' });
  if (p['base'] !== 'light' && p['base'] !== 'dark') errors.push({ path: '/base', message: 'must be light or dark' });
  if (p['packSchemaVersion'] !== THEME_PACK_SCHEMA_VERSION) errors.push({ path: '/packSchemaVersion', message: `must be ${THEME_PACK_SCHEMA_VERSION}` });
  const color = ((p['tokens'] as { color?: Record<string, unknown> } | undefined)?.color ?? {}) as Record<string, unknown>;
  for (const [k, v] of Object.entries(color)) {
    if (!COLORS.includes(k)) errors.push({ path: `/tokens/color/${k}`, message: 'is not a token' });
    else if (typeof v !== 'string' || !/^#[0-9a-f]{6}$/i.test(v)) errors.push({ path: `/tokens/color/${k}`, message: 'must be a #rrggbb colour' });
  }
  const contrast: PackValidation['contrast'][number][] = [];
  const bg = color['bg'];
  const fg = color['text'];
  if (typeof bg === 'string' && typeof fg === 'string' && errors.length === 0) {
    const r = ratio(bg, fg);
    contrast.push({ pair: 'text on bg', ratio: r, min: 4.5, passed: r >= 4.5 });
  }
  return { ok: errors.length === 0, errors, contrast };
}
