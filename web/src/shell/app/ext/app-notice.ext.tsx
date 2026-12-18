import type { ShellExtension } from './types.js';

/** The notice the app's entry point composed from the sections (the sync notice): shown when the session is live and sample data is off. */
export const appNoticeExt: ShellExtension = {
  order: 30,
  notice: (shell) => shell.appNotice?.(),
};
