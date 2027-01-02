# Triage Labels

The skills speak in terms of five canonical triage roles. This file maps those roles to the actual label strings used in this repo's issue tracker.

| Label in mattpocock/skills | Label in our tracker | Meaning                                  |
| -------------------------- | -------------------- | ---------------------------------------- |
| `needs-triage`             | `needs-triage`       | Maintainer needs to evaluate this issue  |
| `needs-info`               | `needs-info`         | Waiting on reporter for more information |
| `ready-for-agent`          | `ready-for-agent`    | Fully specified, ready for an AFK agent  |
| `ready-for-human`          | `ready-for-human`    | Requires human implementation            |
| `wontfix`                  | `wontfix`            | Will not be actioned                     |

When a skill mentions a role (e.g. "apply the AFK-ready triage label"), use the corresponding label string from this table.

Edit the "Label in our tracker" column to match whatever vocabulary you actually use.

## `interactive-only`

Add this label beside the triage label when you write or triage a ticket that a factory run cannot finish:

- It needs a change to a file listed in [What agents may not change](../software-factory.md#what-agents-may-not-change), such as `scripts/assets/` or the `scripts` in `package.json`.
- It is meant for an interactive session for another reason, such as a key or a decision during the work.

An [Architecture Scan](../software-factory.md#architecture-scans) also gives it to a finding that contradicts an ADR or lists a protected file. The ticket says why.

The factory reads only the label, so a sentence in the ticket does not stop a run.

## `architecture-finding`

The factory gives this label to the tickets that an [Architecture Scan](../software-factory.md#architecture-scans) files, beside `needs-triage`. Triage them like all other tickets, and leave the label on: it lets the factory build the ticket although its own App wrote it. Never add it to another ticket.

## `factory:` labels

`factory:` labels are not triage labels: they start runs that cost money or quota, and agents never apply them. `factory:implement` and `factory:implement-mac` build the ticket; `factory:scan-mac` starts an Architecture Scan, which the ticket can give a focus. See [Software Factory](../software-factory.md).
