import type { ReactNode } from 'react';
import { OpenInHosts } from '../../../ui/index.js';
import { useConfiguredHosts } from '../useConfiguredHosts.js';
import type { ShellExtension, ShellState } from './types.js';

function ConfiguredHosts({ shell, children }: { shell: ShellState; children: ReactNode }) {
  // Sample data has its own hosts, so the check against the configured sources is off while it is shown.
  const hosts = useConfiguredHosts(shell.client, !shell.sample.on, shell.place.tab);
  return <OpenInHosts hosts={hosts}>{children}</OpenInHosts>;
}

/** The web hosts of the configured sources, which "Open in" links are checked against (#839). */
export const openInHostsExt: ShellExtension = { order: 20, wrap: ConfiguredHosts };
