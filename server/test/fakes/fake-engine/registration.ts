// The test registration for the fake engine: the one place that adds it to a registry. A test builds the registries the
// product builds (`createRegistrations`), calls this, and the fake sits in the same registry the mock engine does. Nothing
// under `server/src` names it, which is the point of AC-F00-2.3.

import type { ReviewEngine, SettingsRegistry } from '@prdash/contracts';
import type { Registry } from '@prdash/core';
import { registerExtension } from '../../../src/sections/settings/index.js';
import { createFakeReviewEngine, type FakeEngineOptions } from './fake-engine.js';

/** Registers the fake engine the way `registrations.ts` registers a built-in one: with `registerExtension`. */
export function registerFakeEngine(engines: Registry<ReviewEngine>, settingKeys: SettingsRegistry, options: FakeEngineOptions = {}): ReviewEngine {
  const engine = createFakeReviewEngine(options);
  registerExtension(engines, settingKeys, engine);
  return engine;
}
