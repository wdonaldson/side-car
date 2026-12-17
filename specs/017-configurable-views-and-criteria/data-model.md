# Data Model: F17 Configurable views and criteria

Owner section: `criteria` (tier 1). Criteria themselves are not a table: they are a settings collection. The tables below hold history and the one fact the editor needs about use. Nothing here holds a credential or PR text.

## The `criteria` setting

One registered key, `criteria.items` (a settings key is `<section>.<name>`; `registerCriteriaSettings` in `server/src/sections/criteria`).

| Property | Value |
|---|---|
| `combine` | `merge-by-id` (the settings collection type built in F00) |
| `default` | the `criteria` array of `packs/builtin.json`, validated at start; an invalid built-in is a startup failure with the reasons |
| `minScope` | `repo` |
| `globalOnly` | false |
| `tab` | `Views and criteria` |
| item shape | `Criterion` below |

Stored as `setting_override` rows (`key = 'criteria.items'`, `item_id = <criterion id>`, `value = <Criterion JSON>`), written only through `Settings.set` and removed through `Settings.reset`. Reading goes through the resolver: the merged set for a repo scope is the built-ins, then each scope's items down the path, nearest scope winning each id.

Below Global a scope may carry an item that changes only `enabled` and `params` (question 6). The validator on save enforces it: an override row below Global whose `when`, `then`, `kind` or `on` differs from the item it overrides is refused with the reason.

## Criterion (JSON, `CRITERIA_SCHEMA_VERSION` 1.0.0)

Defined by `packages/contracts/src/criteria.ts` and validated by `validateCriterion` (F00). Fields:

| Field | Constraint |
|---|---|
| `schemaVersion` | semver; the major must equal the app's |
| `id` | `^[a-z][a-z0-9-]*(\.[a-z0-9][a-z0-9-]*)+$`, for example `view.low-risk-fast-path`; custom views are `view.custom.<slug>` |
| `kind` | one of nine: `view`, `group`, `urgency`, `auto-review`, `risk-tier`, `fast-path`, `bulk-prefilter`, `agent-detector`, `ranking-flag` |
| `version` | integer from 1; bumped by the service on every save, never by the client |
| `label`, `description?`, `group?` | text; `group` is the editor's list heading (`My queue`, `Attention`, `Custom`, ...) |
| `enabled` | boolean |
| `on?` | `auto-review` only: event kinds |
| `params?` | name to `{type, default, min?, max?, enum?}`; a value of `{param}` in `when` resolves to the current value |
| `when` | `all`, `any`, `not`, a fact test `{fact, op, value}` or a file quantifier (`anyFile`, `allFiles`, `noFile`); depth at most 8, at most 64 nodes |
| `then?` | closed per kind (see the validator); never a write key (`post`, `approve`, `merge`, `comment`, `vote`, `setReviewers`, `setAssignee`, `setLabels`, `close`, `rerunChecks`) |
| `value` of a test | a literal, `{param}`, `{setting}` or `{duration, unit}` |
| per scope | at most 200 criteria |

Locked criteria (the four platform views) carry `then.locked = true` in the built-in pack (added in pack version 2, T016); the service refuses to save over a locked item and the editor shows it read-only. They are listed because "why is this PR in Waiting on me" is still a question.

## Fact definition (the catalogue)

`FactDefinition` in `packages/contracts/src/criteria.ts`, one entry per fact in `server/src/sections/criteria/domain/catalogue.ts`, versioned by `FACT_CATALOG_VERSION` (1.0.0).

| Field | Constraint |
|---|---|
| `id` | a name or dotted name starting lower case, unique (`platform`, `size.linesChanged`, `ai.highestSeverity`) |
| `type` | `bool`, `int`, `duration`, `ratio`, `enum`, `string`, `string[]`, `ref`, `ref[]`, `file-list` |
| `enumValues?` | present exactly when `type` is `enum` |
| `unit?` | for `int` and `duration` |
| `label`, `description`, `example` | shown in the editor picker and the generated catalogue doc |
| `origin` | `platform`, `derived`, `criteria` or `ai` (quarantined) |
| `stratum` | 0 to 4; a criterion that defines a fact may use only facts of a lower stratum |
| `section` | owner section id from `sections.json` |
| `viewerRelative` | true for `*.viewer*` facts: results are per principal |
| `platforms` | `github`, `ado` or both; a fact a platform lacks is `unknown` there |
| `deprecated?` | the catalogue version that deprecated it; a fact is never removed silently |
| `perFile?` | true for the `file.*` facts, which are read inside `anyFile`, `allFiles` or `noFile` over the `files` fact |

Operators (`CriteriaOperator`): `eq`, `in`, `lt`, `lte`, `gt`, `gte`, `between`, `containsAny`, `containsAll`, `isEmpty`, `count`, `glob`, with the file quantifiers. Each names the fact types it applies to and an explanation template. `containsAny` is the only way PR text is reachable and takes literal strings.

## `criterion_version` (migration owned by `criteria`)

One row per saved state of a criterion at one scope. Append-only; survives deletion (AC-F17-3.2).

| Column | Type and constraint |
|---|---|
| `id` | TEXT primary key (ULID) |
| `owner_id` | TEXT NOT NULL |
| `scope_key` | TEXT NOT NULL (the settings scope key) |
| `criterion_id` | TEXT NOT NULL |
| `version` | INTEGER NOT NULL, at least 1; unique with (`owner_id`, `scope_key`, `criterion_id`) |
| `value` | TEXT NOT NULL (the Criterion JSON as saved) |
| `action` | TEXT NOT NULL, one of `save`, `restore`, `import`, `reset`, `delete`, `disable` |
| `restored_from` | INTEGER NULL, the version a `restore` copied; NULL otherwise |
| `saved_at` | INTEGER NOT NULL (UTC ms) |
| `saved_by` | TEXT NOT NULL (the principal id) |

Index: (`owner_id`, `criterion_id`, `scope_key`, `version`). A restore writes a new row with the next version and `restored_from` set; the earlier rows are not touched (AC-F17-1.3). The next version is the largest stored for that scope and criterion plus 1, taken inside the same transaction as the settings write, so a save that names a stale starting version is refused (the two-windows edge case).

Port: `CriteriaHistoryStore` in `packages/contracts/src/criteria-history-store.ts` (new contract, 1.0.0), SQLite adapter in `storage`, in-memory adapter and a shared store suite in `criteria`. Cascades from nothing: history is the user's own and is kept when a source is removed.

## `criterion_seen` (migration owned by `criteria`)

What the editor needs for "matches nothing for 30 days" (question 3).

| Column | Type and constraint |
|---|---|
| `owner_id`, `scope_key`, `criterion_id` | primary key together |
| `first_evaluated_at` | INTEGER NOT NULL |
| `last_matched_at` | INTEGER NULL (never matched) |
| `version` | INTEGER NOT NULL (the version last evaluated) |

Written after a sync's evaluation, only when `last_matched_at` or `version` changes. "Matches nothing for 30 days" is `now - max(first_evaluated_at, last_matched_at or 0) >= 30 days` on a criterion that has been evaluated at least 30 days.

## Events and the live channel

- `criteria.changed` joins `InternalEventKind` in `packages/contracts/src/change-events.ts` (a union change, so a major version of that contract). Payload empty; the reader refetches. Appended once per save, restore, import, reset or delete, in the same unit of work as the settings write.
- `LIVE_KEY_CRITERIA = 'criteria'` in `packages/shared/src/api.ts`: the service maps the kind to the key and the web sections refetch (queue views and counts, the editor).
- Activity: one `criteria` entry per change, already shaped as `{kind: 'criteria', criterionId, fromVersion, toVersion, scope}`, recorded through the Activity recorder passed in by the composition root (`criteria` does not import `activity`).

## API shapes (proposed; typed in `packages/shared/src/api.ts`, T014)

| Route | Meaning |
|---|---|
| `GET /api/v1/criteria?scope=` | the resolved criteria for a scope: id, kind, label, group, enabled, version, locked, `from` (the scope the value came from), override count, `validationIssues` for a stored criterion that no longer validates |
| `GET /api/v1/criteria/:id?scope=` | the full criterion and each layer's value (`explain` of the settings resolver) |
| `PUT /api/v1/criteria/:id?scope=` | save; body carries the criterion and `fromVersion`; answers the new version or the issues (with the floor named) |
| `POST /api/v1/criteria/:id/copy` | "New view from this one": name in, new criterion out |
| `POST /api/v1/criteria/:id/disable`, `DELETE` | turn off, delete (history kept); built-ins can only be disabled or reset |
| `GET /api/v1/criteria/:id/versions?scope=` and `POST .../restore` | history and restore |
| `POST /api/v1/criteria/preview` | a draft criterion in, the PRs that would join and leave, and each PR's per-condition trace |
| `GET /api/v1/criteria/:id/explain?pr=` | the trace of one criterion for one PR, with the version and the scope it resolved from |
| `GET /api/v1/criteria/facts` and `GET /api/v1/criteria/floors` | the catalogue (with "not available yet") and the locked floors |
| `GET /api/v1/criteria/views` | the enabled `view` criteria with counts (what the queue sidebar and Focus filters list) |
| `POST /api/v1/criteria/pack/export`, `POST /api/v1/criteria/pack/import` | M4: rule pack out; pack in with `{added, rejected}` |

No route returns a credential, a locator or PR text beyond what the queue already shows. Every write route is a POST, PUT or DELETE behind the launch token like the rest of the API.

## State: a criterion's life

```text
built-in (version N, from pack) --edit at Global--> override (version N+1) --restore k--> override (version N+2, restored_from k)
        ^                                              |                                     |
        +---------------- reset to built-in -----------+-------------------------------------+
custom (copy) --save--> version 1.. --disable--> enabled=false (listed, off) --delete--> gone from the queue, history kept
```
