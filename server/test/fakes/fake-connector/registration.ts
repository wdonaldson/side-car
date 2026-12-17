// The test registration for the fake platform: the one place that adds it to a registry. A test builds the registries
// the product builds (`createRegistrations`), calls this, and the fake is in the same registry the real connectors use.
// Nothing under `server/src` names it, which is the point of AC-F00-2.2.

import type { SettingsRegistry, SourceConnector } from '@prdash/contracts';
import type { Registry } from '@prdash/core';
import { registerExtension } from '../../../src/sections/settings/index.js';
import { createFakePlatform } from './fake-connector.js';

/** Registers the fake connector the way `registrations.ts` registers a built-in one: with `registerExtension`. */
export function registerFakePlatform(connectors: Registry<SourceConnector>, settingKeys: SettingsRegistry): SourceConnector {
  const { connector } = createFakePlatform();
  registerExtension(connectors, settingKeys, connector);
  return connector;
}
