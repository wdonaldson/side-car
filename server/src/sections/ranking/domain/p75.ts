/**
 * The p75 pickup time a PR is held to (F02 T009, AC-F02-2.4). A team that has its own p75 uses it. A team with no p75 yet
 * (a new team) and a PR that belongs to no team are held to the Global default, `ranking.defaultP75Hours` (24 working
 * hours unless changed), and the breakdown says so. The caller reads the team's p75 from `metrics` and the default from the
 * resolver; this only decides which applies.
 */
export interface HeldTo {
  hours: number;
  from: 'team' | 'default';
}

export function heldTo(teamP75Hours: number | null | undefined, defaultP75Hours: number): HeldTo {
  return typeof teamP75Hours === 'number' && Number.isFinite(teamP75Hours) && teamP75Hours > 0 ? { hours: teamP75Hours, from: 'team' } : { hours: defaultP75Hours, from: 'default' };
}

/** The `p75Hours` and `p75From` a scorer input or a queue item carries. */
export function withHeldTo(teamP75Hours: number | null | undefined, defaultP75Hours: number): { p75Hours: number; p75From: HeldTo['from'] } {
  const { hours, from } = heldTo(teamP75Hours, defaultP75Hours);
  return { p75Hours: hours, p75From: from };
}
