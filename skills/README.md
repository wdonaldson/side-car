# Agent skills

One folder per area, in the [Agent Skills](https://agentskills.io) format: a `SKILL.md` whose `description` tells an agent when to load it. [AGENTS.md](../AGENTS.md) routes to them. `npm run check:skills` (an M0 issue) will fail when the AGENTS.md table and this folder disagree, or when a skill names a file or command that no longer exists.

| Skill | Load when the agent |
|---|---|
| [`prdash-contributing`](prdash-contributing/SKILL.md) | picks an issue, claims it, opens or updates a PR, handles review, CI or evidence |
| [`prdash-specs`](prdash-specs/SKILL.md) | writes or refines a feature spec, an epic or an issue, or makes an issue agent-ready |
| [`prdash-connectors`](prdash-connectors/SKILL.md) | touches GitHub or Azure DevOps API code, sync or rate limits |
| [`prdash-agent-runner`](prdash-agent-runner/SKILL.md) | works on worktrees, engines, prompts, findings or auto-review |
| [`prdash-security`](prdash-security/SKILL.md) | touches credentials, the local server, agent tool permissions or anything that might hold a secret |
| [`prdash-storage`](prdash-storage/SKILL.md) | changes the SQLite schema, migrations, settings keys or the scope cascade |
| [`prdash-ui`](prdash-ui/SKILL.md) | builds a view, panel, shortcut or the diff viewer |
| [`prdash-tests`](prdash-tests/SKILL.md) | writes or runs tests or fixtures |
