# 0004. Factory Runs Act as One GitHub App and Cannot Change Their Own Guardrails

All factory tasks act as one private GitHub App, and each run gets a short-lived token narrowed to its task. The limits on that App are enforced by GitHub where possible: it may write only `factory/**` branches, it has no permission for workflows, administration or secrets, and it is on no bypass list for `main`. Where GitHub cannot enforce a limit, the publish stage does: it refuses to push commits that touch workflows, the sandbox, the factory's scripts or agent instructions. An agent that could edit these would be setting its own rules for the next run.

The same applies to the settings of the required checks: publish also refuses changes to the configuration of the linter, formatter, compiler, test tools, build, Repowise and npm, and to everything in `package.json` except dependencies. Otherwise an agent could pass a check by turning it off.

## Considered Options

- **`GITHUB_TOKEN`**: no stored key, but CI on every agent push waits for a human click.
- **A personal access token**: the agent acts as the code owner, who then cannot approve its PRs.
- **Separate Apps for writing and reviewing**: twice the long-lived keys for little protection, because the agent stage never sees either.
- **Allowing changes to protected paths and relying on human review**: one overlooked line would loosen every later run, and it would not survive auto-merge.

## Consequences

- The App key and the model key live in a GitHub environment that only `main` can use. Every task must therefore start from an event that uses `main`'s workflow files, and CI on PRs runs without secrets.
- `main` has two rulesets. Required checks have no bypass, not even for the code owner. Approval can be bypassed by the code owner, on PRs only, because GitHub does not let authors approve their own PRs. Auto-merge can later be enabled by relaxing only the approval ruleset.
- The approval ruleset also requires approval of the most recent push. In a test, the App's approval counted on a PR the code owner had opened, so without this rule the App could add commits to such a PR, approve them and merge. The cost: after pushing a fix to the App's PR, the code owner has to merge with the bypass. The App could still approve and merge a PR that contains only the code owner's commits, which is accepted.
- If a required check itself breaks, the code owner has to edit the ruleset.
- Required checks bind everyone, so rules meant only for agents are enforced in the factory run, not in CI.
- A feature that needs different check settings needs a PR from a human first.
- Changes to protected paths are always made by a human. A refused run pushes nothing and keeps its change as a patch on the Actions run.
- The App's private key is long-lived, because keyless login needs an organization-owned App.
- Claude in the Agent Dev Container uses the developer's own token, so GitHub cannot tell it from the code owner. It could apply trigger labels or use the approval bypass. This is accepted because a human is present and permission prompts are on there.
