import { ToastProvider } from '../../../ui/index.js';
import type { ShellExtension } from './types.js';

/** The toasts every screen can raise. */
export const toastExt: ShellExtension = {
  order: 20,
  provide: ({ children }) => <ToastProvider>{children}</ToastProvider>,
};
