import { SessionContext } from '../../../ui/index.js';
import { SessionLost } from '../SessionLost.js';
import type { ShellExtension } from './types.js';

/** The page's session (AC-F18-8.14): the first 401 loses it, and then one message at the top says so and nothing else is shown above the screens. */
export const sessionExt: ShellExtension = {
  order: 10,
  provide: ({ session, children }) => <SessionContext.Provider value={session}>{children}</SessionContext.Provider>,
  notice: (shell) => (shell.signedOut ? <SessionLost /> : undefined),
};
