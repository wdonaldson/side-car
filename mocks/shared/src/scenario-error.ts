/** A scenario file that does not validate; `problems` lists every one, not just the first. */
export class ScenarioError extends Error {
  constructor(readonly problems: readonly string[]) {
    super(`Invalid scenario:\n${problems.map((p) => `  - ${p}`).join('\n')}`);
    this.name = 'ScenarioError';
  }
}
