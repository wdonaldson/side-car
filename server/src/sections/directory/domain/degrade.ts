/**
 * What degrades when a credential cannot read group membership (F01 T029, AC-F01-6.3). The app says so, and what would fix it,
 * instead of guessing: where the platform did not say (`null`), it claims nothing.
 */
export const DEGRADED_FEATURES = ['team-review-requests', 'codeowners-teams', 'load-by-team'] as const;
export type DegradedFeature = (typeof DEGRADED_FEATURES)[number];

export interface Degradation {
  feature: DegradedFeature;
  /** The feature, as the user knows it. */
  title: string;
  /** How it degrades. */
  effect: string;
  /** What would fix it, for this platform. */
  fix: string;
}

export interface DegradeInput {
  /** The source's platform (`github`, `ado`). Any other gets a generic remedy. */
  platform: string;
  /** What the connector recorded: true, false, or null when the platform did not say (a fine-grained GitHub token, an edition without a Graph). */
  groupsReadable: boolean | null;
}

const FIX: Record<string, string> = {
  github: 'Add the read:org scope to the token (a classic token), or use a token that can read your organisation’s teams.',
  ado: 'Give the token the Graph (read) scope so teams and groups can be read, then sync again.',
};
const GENERIC_FIX = 'Give the credential the permission to read teams and groups on this source, then sync again.';

export function degradations(input: DegradeInput): Degradation[] {
  if (input.groupsReadable !== false) return [];
  const fix = FIX[input.platform] ?? GENERIC_FIX;
  return [
    {
      feature: 'team-review-requests',
      title: 'Review requests to your teams',
      effect: 'A review requested from a team you belong to is not recognised as yours, so it does not show as waiting on you.',
      fix,
    },
    {
      feature: 'codeowners-teams',
      title: 'Code owner rules that name a team',
      effect: 'Rules that name a team do not match you, so those files are not counted as yours to review.',
      fix,
    },
    {
      feature: 'load-by-team',
      title: 'Review load by team',
      effect: 'The load of each team is blank, because the members of a team cannot be listed.',
      fix,
    },
  ];
}
