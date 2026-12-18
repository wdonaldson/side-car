import { useCallback, useMemo, type ReactNode } from 'react';
import { ApiError } from '@prdash/shared';
import { NoDataProvider, useDataState, type NoDataActionId } from '../../../ui/index.js';
import type { ShellExtension, ShellState } from './types.js';

function NoData({ shell, children }: { shell: ShellState; children: ReactNode }) {
  const { client, sample, say, go } = shell;
  // Why a screen may be empty (F18 story 8): one read of the real data state for the whole shell, never of the sample client.
  const dataState = useDataState(client, shell.live);
  const { retry: rereadDataState } = dataState;
  // What the buttons of an empty screen do (they are the same on every screen, so they are the shell's).
  const act = useCallback(
    (id: NoDataActionId) => {
      if (id === 'open-sources' || id === 'open-credentials') go({ tab: 'settings', params: {} });
      else if (id === 'open-queue') go({ tab: 'queue', params: {} });
      else if (id === 'try-sample') sample.enter();
      else if (id === 'retry') rereadDataState();
      else if (id === 'sync-now') {
        client.syncNow().then(
          () => say('Syncing now.'),
          (e: unknown) => say(e instanceof ApiError ? e.message : 'The service did not answer.'),
        );
      }
    },
    [go, sample, rereadDataState, client, say],
  );
  const noData = useMemo(() => ({ read: dataState.read, sample: sample.on, canSample: !sample.on, act }), [dataState.read, sample.on, act]);
  return <NoDataProvider value={noData}>{children}</NoDataProvider>;
}

/** The reason a screen is empty (no source, no token, nothing synced yet) and what its buttons do, read once for the whole shell (F18 story 8). */
export const noDataExt: ShellExtension = { order: 30, wrap: NoData };
