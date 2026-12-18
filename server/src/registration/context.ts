import type { Extension, ReviewEngine, SourceConnector } from '@prdash/contracts';
import type { LoggerFactory, Registry } from '@prdash/core';
import type { FocusReasonModule } from '../sections/focus/index.js';
import { registerExtension, type createSettingsRegistry } from '../sections/settings/index.js';

export type Env = Readonly<Record<string, string | undefined>>;

/**
 * What every registration starts from (ADR-0013, ADR-0025): the environment, the registries it may add to, and `add`, which registers an
 * extension together with its own settings keys (a key outside the extension's namespace is refused). A built-in extension is a file in
 * this folder, listed by the generated `index.ts`: no loading from outside the repository, and nobody edits a shared list.
 */
export interface RegistrationContext {
  env: Env;
  logs?: LoggerFactory;
  settingKeys: ReturnType<typeof createSettingsRegistry>;
  connectors: Registry<SourceConnector>;
  engines: Registry<ReviewEngine>;
  focusReasons: Registry<FocusReasonModule>;
  add: <T extends Extension>(registry: Registry<T>, ext: T) => void;
  /** Builds a shared part the first time it is asked for, and gives the same one after (the network fetch both connectors use). */
  once<T>(key: string, make: () => T): T;
}

/** What one built-in adds: settings keys, a connector, the Focus reasons, an engine. It may be async (the mock engine is imported only when asked for). */
export type Registration = (ctx: RegistrationContext) => void | Promise<void>;

export function createRegistrationContext(parts: Pick<RegistrationContext, 'env' | 'settingKeys' | 'connectors' | 'engines' | 'focusReasons'> & { logs?: LoggerFactory | undefined }): RegistrationContext {
  const kept = new Map<string, unknown>();
  const { logs, ...rest } = parts;
  return {
    ...rest,
    ...(logs === undefined ? {} : { logs }),
    add: (registry, ext) => registerExtension(registry, parts.settingKeys, ext),
    once: <T,>(key: string, make: () => T): T => {
      if (!kept.has(key)) kept.set(key, make());
      return kept.get(key) as T;
    },
  };
}
