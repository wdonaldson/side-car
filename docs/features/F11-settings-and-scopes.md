# F11 Settings and scoped overrides

**Epic:** [#12](https://github.com/wdonaldson/pr-review-dash/issues/12)

- Milestone: M1 (Global settings), M4 (full cascade UI)
- Status: Specified
- Prototype: Settings (top nav, gear icon)

## Problem

Admin settings were crowding the review screen. Different projects need different engines, models, prompts, thresholds, setup commands and credentials.

## User stories

- As a user, I find Settings in the top nav, not in a page header or the action column.
- As a user, I set defaults once and override them for a source, an org or project, or a repo.
- As a user, I can always tell where a value comes from, and reset an override.

## Behaviour

- **Scope tree** on the left. **By default it shows Global and the repos only**, so most people change a setting everywhere or for one repo. An **Advanced** switch shows the full tree: Global defaults → each source (GitHub, each ADO org) → orgs or projects → repos. Each node shows how many settings it overrides. Overrides made at hidden levels still apply and still show where a value comes from.
- **Header**: breadcrumb, the scope's name and level, and "N overridden here".
- **Tabs**:
  - Focus and urgency (Immediate action criteria, [F03](F03-focus.md));
  - Review agent;
  - Auto-review;
  - Local code and worktrees;
  - Credentials;
  - Limits and budget (Global only);
  - Local storage (Global only).
- Every overridable control shows either "Inherited from <scope> · Override" or "Overridden here · Reset". Changing a value at a non-Global scope creates an override. Inherited controls are visually muted.
- Global-only settings, seen from another scope, show a note and a "Go to Global" button.
- The resolver is `settings.get(key, scope)` ([ADR-0006](../adr/0006-settings-scope-cascade.md)). Every module uses it.
- Export and import of settings, prompts and rules, with no secrets.

## Overridable settings (initial)

fireOn_* (each urgency criterion), fireDays, fireBranches, fireExpiry, engine, defaultModel, useTiers, tiers, maxTurns, preset, autoReview, raiseOn, setupCmd, setupText, apiMethod, apiPath, gitMethod, gitPath, licCmd, licKeySrc, licKeyPath, licEnv, localUrl, localModel, azureUrl, azureDeploy, riskRules.

## Acceptance criteria

- [ ] The resolver returns the nearest value from the repo up to Global for every key, with property tests over random trees.
- [ ] The UI shows the correct source for every value at every level of the fixture tree.
- [ ] Override, Reset and editing an inherited value behave as described.
- [ ] Global-only settings can't be overridden.
- [ ] Export contains overrides and no secrets.
