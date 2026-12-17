// Public surface of the web side of `directory`: Settings → Identity. The shell mounts it; nothing else here is imported from outside.
export { IdentityPanel } from './IdentityPanel.js';
export type { IdentityApi, IdentityPanelProps, LiveSubscribe } from './IdentityPanel.js';
export { APART, LIMITED, LINKED, NONE, SUGGESTED, fakeIdentityApi } from './identity-fixtures.js';
