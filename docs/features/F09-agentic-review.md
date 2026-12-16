# F09 Agentic review

**Epic:** [#10](https://github.com/wdonaldson/pr-review-dash/issues/10)

- Milestone: M3 (claude -p, worktrees, prompts), M4 (other engines)
- Status: Specified
- Prototype: action column → AI review; Settings → Review agent and Local code

## Problem

AI review is most useful when it sees the whole codebase, runs before a person looks, and doesn't add noise. The reviewer usually already has the repo cloned.

## User stories

- As a reviewer, every PR I open already has an AI review that read my local clone of the repo, not just the diff.
- As a reviewer, I re-run a review with a different model when the first one looks shallow.
- As an admin of my own setup, I choose the engine, the models per risk tier and the prompt, globally or for one project or repo.

## Behaviour

- **Engines**:
  - Claude Code CLI (`claude -p`, the default);
  - Anthropic API key;
  - a licensed agent CLI (any CLI that runs in a folder and prints JSON, with a license key from a file, the keychain or an environment variable);
  - a local LLM (any OpenAI-compatible endpoint);
  - Azure OpenAI;
  - PR-Agent results read from CI.

  The engine is chosen per scope ([F11](F11-settings-and-scopes.md)).
- **Models**: a default model, and optionally one per risk tier (for example Opus for high, Sonnet for medium, Haiku for low). The user can re-run with another model from the action column.
- **Local code**:
  - The app finds the clone by scanning folders for matching git remotes.
  - It fetches the PR ref and creates a detached worktree at `<root>/<repo>/pr-<n>`.
  - It runs the engine there with read-only tools, a turn cap and a timeout.
  - It removes the worktree on merge or close, after N idle days, or at the disk cap.
  - An optional setup command (for example `npm ci`) can be set per scope.
  - With no clone, the review is diff-only and the UI offers Locate or Clone.
  - Open the worktree or the clone in VS Code or a terminal. The local service runs `code <path>`, or opens a terminal at the path.
- **Prompt**:
  - presets in a library (Default, Security focus, Agent-authored strict, Dependency updates), editable, with `{{variables}}`;
  - each scope picks a preset;
  - "Run test review" shows the filled-in prompt and the raw JSON.
- **Output**: JSON with a summary, a risk level, findings (file, line, severity high/medium/low, title, body, suggested fix) and questions for the author. Invalid JSON is retried once and then shown as an error, never guessed at.
- **Findings**: shown ranked and collapsed in the queue. The thread list holds them as AI suggestions, with Post to PR and Dismiss.
- **Limits**: reviews at once, per hour and per day, a spend cap, skip over size, and pause on battery.
- **Cost and time** are recorded for every run.
- **Hardening**: PR text is untrusted. Tools are read-only with no network, and the working directory is locked to the worktree. Output is data only.

## Acceptance criteria

- [ ] A fixture PR in a fixture repo gets a detached worktree, a `claude -p` run with the configured flags, and parsed findings stored in SQLite.
- [ ] The user's clone (its branch, index and working files) is byte-identical before and after a run.
- [ ] Worktrees are removed by each cleanup trigger.
- [ ] No clone: the run is diff-only and labelled so.
- [ ] Engine and model resolve through the scope cascade (for example, the fixture Data project uses the local LLM).
- [ ] A prompt-injection fixture (a PR description telling the agent to post or edit files) results in no tool use beyond read-only, and no posts.
- [ ] Limits are enforced; a run over the spend cap is queued, not started.
- [ ] Open in VS Code and Terminal work on macOS, Windows and Linux.

## Open questions

- Ship "Ask the PR" chat in M3 or Later? Proposed: Later.
