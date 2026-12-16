# specs/

Execution specs, one folder per feature **being built or already built**, made by [spec-kit](https://github.com/github/spec-kit). Scope does not start here: it lives in the feature's epic on the [project board](https://github.com/users/wdonaldson/projects/1) ([index](../docs/features/README.md)).

A folder appears when someone runs `/speckit-github-pull <epic>`:

```
specs/003-focus/
  github/        snapshot of the epic and its sub-issues (never edit by hand)
  spec.md        the feature's spec: ACs with the epic's IDs, visuals, backlog
  plan.md        how it is built, checked against the constitution
  research.md, data-model.md, contracts/   design notes from /speckit-plan
  tasks.md       every task linked to its GitHub sub-issue (#N)
```

The folder number is the feature number (F03 → `003`). The flow is in [docs/development-model.md](../docs/development-model.md#from-epic-to-code-spec-kit).
