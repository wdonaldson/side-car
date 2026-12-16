/**
 * The size limit (research/agent-cost-and-runner.md, "Caps and newcomer defaults"): a pull request over 1,500 changed
 * lines or 60 files is skipped before the engine runs, with the reason. The runner's admission does not apply this
 * yet; the harness does, so a prompt or model change is never scored on a PR the product would not send.
 */
export interface SizeLimit { files: number; lines: number }
export const SIZE_LIMIT: SizeLimit = { files: 60, lines: 1500 };

export function skipReason(size: { files: number; lines: number }, limit: SizeLimit = SIZE_LIMIT): string | null {
  if (size.files <= limit.files && size.lines <= limit.lines) return null;
  return `Skipped: this pull request is too large to review (${size.files} files, ${size.lines.toLocaleString('en-US')} lines; the limit is ${limit.files} files or ${limit.lines.toLocaleString('en-US')} lines).`;
}
