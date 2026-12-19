import type { ComponentType, ReactNode } from 'react';
import type { ApiClient } from '@prdash/shared';
import type { PrStatusSource } from '../pr-status.js';
import type { Place } from '../routes.js';
import type { SampleControl } from '../sample-mode.js';
import type { DataStateLive, Session } from '../../../ui/index.js';

/** What a shell extension may read of the shell it extends: the place, the clients and the sample state. */
export interface ShellState {
  /** The service's client: Settings, About and the bar read from it. */
  client: ApiClient;
  place: Place;
  go: (place: Place, options?: { replace?: boolean }) => void;
  /** Sample data's state, and the client the data screens read from (`dataApi`). */
  sample: SampleControl & { dataApi: ApiClient };
  /** What is known about the pull request a place names. */
  status: PrStatusSource;
  /** True once the first 401 has lost the session (AC-F18-8.14). */
  signedOut: boolean;
  /** The live channel the app's entry point composed, for the data state a screen's empty message reads. */
  live: DataStateLive | undefined;
  /** Says something to screen readers (a polite live region). */
  say: (text: string) => void;
  /** The notice the app's entry point composed from the sections (`ShellProps.notice`), made only when asked for; `undefined` when it composed none. */
  appNotice: (() => ReactNode) | undefined;
  openSettings: () => void;
}

/**
 * One cross-cutting part of the app frame (F00 T103, ADR-0025): a provider around the shell, a wrapper around the frame, and/or a notice above
 * every screen. A file `ext/<name>.ext.tsx` exports it as `export const <name>Ext: ShellExtension`; the generated `ext/index.ts` lists them and
 * `Shell.tsx` names none, so adding one is adding a file and running `npm run gen -- shell-ext`.
 */
export interface ShellExtension {
  /** Where it sits among the others: lower is outer (providers, wrappers) and wins (notices). Use numbers with gaps (10, 20, 30). */
  order: number;
  /** A provider outside the shell frame, for what the frame itself reads (the session, the toasts). It sees only the page's session. */
  provide?: ComponentType<{ session: Session; children: ReactNode }>;
  /** A wrapper inside the frame, around the top bar and the screens. It is a component, so it may use hooks. */
  wrap?: ComponentType<{ shell: ShellState; children: ReactNode }>;
  /** The notice above every screen, or `undefined` when it has none to show. The first extension (by `order`) with one wins. */
  notice?: (shell: ShellState) => ReactNode | undefined;
}
