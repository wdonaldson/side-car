## Labels

| Label | Meaning |
|---|---|
| `type:epic`, `type:feature`, `type:task`, `type:bug` | What kind of work it is |
| `area:*` | Which part of the system: connectors, queue, focus, review, conversations, agent, settings, credentials, storage, health, ui, infra, docs |
| `agent-ready` | Spec link, acceptance criteria, scope, test plan and evidence are all there. Pick it up if it isn't also `blocked`. |
| `needs-decision` | The owner must decide something first |
| `needs-triage` | New and not yet sorted |
| `in progress` | Claimed (set by the claim bot once it exists) |
| `good first issue`, `help wanted` | Good places to start |
| `approved-for-ci` | The maintainer approved running the expensive checks |
| `blocked` | Waiting on another issue, named in the body |

Priority, size and status are fields on the project board, not labels.
