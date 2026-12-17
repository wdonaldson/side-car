// Public surface of the web side of `credentials`: Settings → Credentials. The shell mounts it through `settingsPanels`; nothing
// else here is imported from outside.
export { CredentialsPanel } from './CredentialsPanel.js';
export type { CredentialsApi, CredentialsPanelProps } from './CredentialsPanel.js';
export { scopeRefFor, showCredential, warningsFor } from './labels.js';
export type { CredentialWarning } from './labels.js';
export { createChanges } from './changes.js';
export type { Changes } from './changes.js';
export { fakeCredentialsApi, ADO_KEYCHAIN, GITHUB_FILE, GH_LOGIN, NOW as FIXTURE_NOW } from './credentials-fixtures.js';
