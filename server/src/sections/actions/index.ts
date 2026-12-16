// The only public surface of `actions`: its route handlers. Minting and redeeming action ids, and building an
// ActionContext, stay inside the section (ADR-0012); a test pins this export list.
export { actionHandlers } from './handlers.js';
export type { ActionsDeps, WritesResolver } from './actions.js';
