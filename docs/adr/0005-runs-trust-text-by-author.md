# 0005. Factory Runs Trust Text by Its Author, and Only Explore Reads Strangers' Text

Anyone can write tickets and comments in this public repo, and no prompt or filter reliably stops such text from steering an agent. We therefore decide by author which text reaches which run. A **trusted author** is an account on an explicit list in a protected path, currently only the code owner; text last edited by anyone else is not trusted. Only explore reads a stranger's ticket, and explore can do nothing but post a comment. Implement refuses a spec ticket that a trusted author did not write and last edit.

## Considered Options

- **Trusting every collaborator**: adding a collaborator would silently widen what agents obey.
- **Giving implement the original request and explore's comment as context**: useful, but it would carry a stranger's text into a run that writes code. A human writes what matters into the spec instead.
- **Reading the ticket when the run starts**: simpler, but a stranger could change it after the label was applied.
- **Relying on prompt wording or detecting injections**: we mark strangers' text as data, but do not count that as protection.

## Consequences

- A trigger label approves one fixed version: title and body come from the label event, and comments count only if written and last edited before it. Later edits need a new label. A run on the code owner's Mac gets no label event, so it refuses a ticket whose title or body changed after the label ([ADR 0007](0007-subscription-runs-on-the-code-owners-mac.md)).
- Implement reads one linked ticket: the direct parent of a ticket split from a larger spec, because the shared decisions live there. Only the parent's title and body are read, as background. A trusted author must have written and last edited it, before the label was applied; otherwise the run refuses. A stranger's request is therefore linked from a spec as plain text, never set as its parent.
- A stranger's edit just before the label can still reach explore. This is accepted because explore only comments.
- Text written by the App is not trusted, with two exceptions: the automated review's findings, which rework reads, and Architecture Findings, described next.
- **Addition of 2027-01-02:** implement also accepts a ticket that the App wrote, if it is an Architecture Finding, only the App or a trusted author ever edited its title and body, and a trusted author applied the trigger label. An Architecture Scan reads only code from `main`, tickets that a trusted author wrote and last edited, and earlier findings with the closing comments of trusted authors. No stranger's text can therefore reach a finding, and the label still means that a human has read it. Without this exception, the code owner would have to copy each finding into a ticket of their own. Comments by the App stay untrusted.
- Explore has its own model key in its own workspace, so a leak there neither spends nor stops the other tasks' budget.
- A spec may be drafted by Claude in the Agent Dev Container, which posts as the code owner and may have read a stranger's text. GitHub cannot tell the difference, so a human reads the whole spec on GitHub before applying the trigger label, and Claude never applies one.
- A manipulated agent can still leak its model key in encoded form, and automated review can be led to a false pass. A human merge is the brake for the latter, so auto-merge must not rely on the automated review alone.
