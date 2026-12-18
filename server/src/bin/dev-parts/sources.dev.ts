import type { DevContribution } from './context.js';

/** Sources run for real against the mock platforms (in memory, fake tokens): sync, the live channel, the directory, the criteria API and the credentials panel read the same in-memory database. */
export const sourcesDev: DevContribution = ({ sources }) => ({
  sources: { sources: sources.service, exclusions: sources.exclusions },
  sync: sources.sync,
  live: sources.live,
  directory: sources.directory,
  criteria: sources.criteria,
  credentials: sources.credentials,
});
