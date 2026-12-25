# What Sandcastle adds over running an agent directly in Actions

Research for [#2](https://github.com/ki-zeitalter/k-bot/issues/2), done 2026-12-25. Facts and trade-offs only; the decision belongs to a human.

**Examined:** `@ai-hero/sandcastle` 0.20.0, the latest npm release (2026-12-17), read at `main` commit [`0ac728e`][sc] (2026-12-22, a few unreleased fixes ahead of 0.20.0). Also the `release/v1` branch at [`2463a2f`][v1]. Source and docs were read; nothing was installed or run.

## Short answer

- Sandcastle is a TypeScript library, not a GitHub Actions integration. `sandcastle init` generates no workflow. Triggers, label handling, permissions, pushing and opening PRs stay ours to write either way.
- What it adds over a plain CLI step: one `run()` call across seven agent CLIs, a choice of sandboxes, a fresh-context loop with a stop signal, an idle timeout, branch and worktree handling, and schema-checked output with retries.
- With only Claude Code, much of that overlaps with CLI flags: turn cap, spend cap, JSON schema output and session resume. The idle timeout, the loop, the sandboxes and the common interface do not.
- **It does not restrict outbound network access.** No sandbox closes the network by default, and there is no domain allowlist. A default-deny allowlist must be built outside Sandcastle, with or without it.
- **No built-in Gemini CLI or Antigravity agent.** A Gemini CLI request and PR were declined. Gemini models look reachable through the built-in Pi, OpenCode or Copilot agents, or by writing our own agent provider.
- Public label-triggered examples exist, including the course repo and Sandcastle's own. They pass the agent credential as an Actions secret, and their implement runs use **no sandbox** on the runner.
- It is pre-1.0, moves fast, and has a 1.0 in progress with a different sandbox model.

## Findings

### Isolation

| Option on a Linux runner | What it isolates | Cost or catch |
| --- | --- | --- |
| `noSandbox()` | Nothing. The agent can read and write whatever the user can, and [sees the whole shell environment][no-sandbox]. | None. Same exposure as a plain CLI step. |
| `bwrap()` | Files, processes and env. Home is private; [network stays open][native]. | Ubuntu 24.04 [blocks the user namespaces it needs][bwrap-guide], so a setup step with `sudo` is required. |
| `docker()` / `podman()` | Container with the repo mounted. | An image to build and keep current. |
| Cloud sandboxes (E2B, Modal, Vercel, Daytona, Sprites, Cloudflare) | Own filesystem, off the runner. | [Another account and credential][isolated]. |

- Sandcastle's docs say a throwaway CI runner can already be the boundary, and that a second one ["only adds setup"][ci-boundary]. That boundary protects your machine. It does not protect secrets that are present on the runner.
- The course workflow says keeping the GitHub token out of the agent's step ["is not a wall"][not-a-wall], because the agent shares a machine with other steps that hold it.
- The `release/v1` branch's own workflow has moved to `bwrap()`, so the agent [cannot read `GH_TOKEN` from other processes through `/proc`][v1-wf].
- GitHub's Linux runners have [passwordless `sudo`][gh-sudo]. Inference: a firewall set up on the runner could be undone by an unsandboxed agent running as the same user.
- The `ubuntu-24.04` image ships [Docker and Podman][runner-image], so the container options need no engine install.

### Outbound network

- The docs are explicit: ["No kind of sandbox closes the network by default"][containment], Sandcastle "doesn't filter that traffic", and an agent following planted instructions can send out anything it can read.
- `docker()` and `podman()` have a [`network` option][docker-network] that attaches the container to a network you made. `bwrap()` has [no such option][containment].
- A Docker network created with [`--internal`][docker-internal] has no external route. The agent still needs its model API, so an allowlist means running a filtering proxy that is reachable from that network. Sandcastle supplies no proxy.
- Some cloud providers expose their own controls, for example [`networkPolicy` on Vercel][vercel-net].
- Claude Code has its own sandbox with allowed domains, which Sandcastle can pass through as config. Its type comments say this covers sandboxed commands only, [not in-process tools such as WebFetch][cc-net]. It is also Claude-specific, and Sandcastle advises [turning off the agent's own sandbox][nested] inside a native one.

### Credentials

- Sandboxed runs get only variables [declared in `.sandcastle/.env` or passed in a provider's `env` option][env]. A declared key with an empty value is taken from the host environment, which suits Actions secrets.
- Everything passed in is readable by the agent, including the model key.
- Claude Code accepts [`CLAUDE_CODE_OAUTH_TOKEN` or `ANTHROPIC_API_KEY`][agents].
- Prompt templates can run shell commands such as `gh issue view`. These run [inside the sandbox][shell-expr], so using them for tickets means giving the sandbox a GitHub token. Fetching the ticket in an earlier step avoids that.

### Branches and commits

- Three [branch strategies][branches]: commit to the current branch (`head`), use a temporary branch and merge it back, or use a named branch. The last two use a git worktree.
- Bind-mount sandboxes [mount `.git/config` and hooks read-only][git-ro], so an agent cannot plant code for Sandcastle's host-side git commands. The docs warn that this does not cover git commands you run yourself afterwards.
- `run()` returns the [branch and commits][run-result]. In both public examples, workflow steps do the push and open the PR.
- On a runner that checks out one branch for one job, the worktree features add little.

### Loops, timeouts and limits

| Control | Sandcastle | Without it |
| --- | --- | --- |
| Repeat with fresh context | [`maxIterations`, default 1][run-opts], stopped early by a [completion signal][signal] | Shell loop |
| Silent agent | [Idle timeout, default 600 s][run-opts] | No direct equivalent found; job timeout only |
| Total time | [`AbortSignal`][cancel] | `timeout-minutes` |
| Turn cap | [`maxTurns`, Claude only][cc-opts] | [`--max-turns`][cc-cli] |
| Spend cap | [`maxBudgetUsd`, Claude only][cc-opts] | [`--max-budget-usd`][cc-cli] |

- The turn and spend caps apply [per iteration, not per run][cc-limits], and hitting one does not fail the run. Worst-case spend is roughly the cap times `maxIterations`, plus any resumes.
- Sandcastle [does not retry provider errors][no-retry] such as rate limits. It fails fast.
- The loop does not know about our checks. "Stop after a fixed number of failed tries and hand over" is still ours to build.

### Structured output

- The agent prints JSON inside a tag, and Sandcastle [validates it against a schema][output]. With `maxRetries`, it resumes the same session and asks for a corrected answer. The run must use one iteration.
- Because this works through prompt text, it is not tied to one vendor.
- Claude Code alone offers [`--json-schema`][cc-cli]. Anthropic's own action exposes a [`structured_output` output and a `label_trigger` input][cca-action].

### Supported agents and Gemini

- Built in: [Claude Code, Codex, GitHub Copilot CLI, Cursor, OpenCode, Pi and Mistral Vibe][agents].
- Gemini CLI: the maintainer declined the [request][issue-513] and closed the [PR][pr-579], pointing to the public `AgentProvider` interface instead. The [scope note][oos] records this. No [community providers][community] are listed yet.
- Routes to a Gemini model, none tested:

| Route | Evidence | Catch |
| --- | --- | --- |
| `pi()` | Pi documents [`GEMINI_API_KEY`][pi-gemini] | Not Google's agent |
| `opencode()` | OpenCode source reads [`GEMINI_API_KEY`][oc-gemini] | Not Google's agent |
| `copilot()` | GitHub lists [Gemini models in Copilot CLI][copilot-gemini] | Logs in with a GitHub token, not a Gemini key |
| Custom provider for Antigravity CLI | Its changelog mentions [print mode, `stream-json` output, resume and `GEMINI_API_KEY` sessions][agy-changelog] | We write and maintain the adapter |

- A custom provider must supply [a print command and a stream parser][provider-iface]; session storage is optional in the type. Upstream's [checklist][provider-check] for built-ins also wants the prompt on stdin, a permission bypass flag and env-based login.
- Switching agent is a small change in the script. Skills, prompts, installed CLI, secret name and vendor-only options such as spend caps still differ.

### Public examples triggered by labels

| | Sandcastle's own repo | Course repo `ai-hero-dev/cohort-005-project` |
| --- | --- | --- |
| Where | [`agent-implement.yml`][sc-wf] on `main` | [`agent-implement.yml`][co-wf] on branch `live-run-through`; its `main` has no workflows |
| Trigger | `issues: labeled`, `agent:implement` | Same |
| Tasks | Implement, review, PR rework, branch update | Explore, implement, implement spec, review |
| Agent secret | `CLAUDE_CODE_OAUTH_TOKEN` | `CLAUDE_CODE_OAUTH_TOKEN`; a comment says [`ANTHROPIC_API_KEY` works instead][co-key] |
| Sandbox (implement) | [`noSandbox()`][sc-ts] | [`noSandbox()`][co-ts] |
| GitHub token in the agent's step | Yes, set for the whole job | No, set only on the steps that need it |

Patterns worth knowing:

- The course's explore workflow [splits reading from writing][co-explore]: the agent's job returns a plan, and a second job without an agent validates and applies it.
- The course filters ticket comments to [owners, members and collaborators][co-filter]. The issue body is still passed in.
- Both can use a personal access token. Labels applied with `GITHUB_TOKEN` [do not start another workflow][gh-token], so a chain of label-triggered runs needs another identity.
- Neither checks who applied the label. GitHub lets anyone with the [triage role or higher][gh-roles] apply labels, so "code owner only" needs an explicit check or tight role control.

`sandcastle init` writes a [`.sandcastle/` directory][init]: a main script, prompts, an env example and, for containers, a Dockerfile. With GitHub Issues, its non-blank templates look up issues labelled `Sandcastle` from inside the run. They are not event-driven. Init does not offer `noSandbox()` as a choice.

### Maturity and rate of change

- First published 2026-03-26. The [npm registry][npm] shows 55 stable versions by 2026-12-17, nine of them between 2026-11-27 and 2026-12-17. MIT licence; one maintainer wrote most commits.
- The [changelog][changelog] marks breaking changes in 0.2.0, 0.3.0, 0.4.1, 0.4.8 and 0.5.0, all by April 2026. Later ones are not always labelled: 0.6.6, a patch release, [replaced public session exports][cl-066], and 0.19.0 [changed env precedence][cl-019] for two cloud providers. Pinning an exact version matters.
- 1.0 prereleases are on npm. In v1, `docker()` [mounts nothing from the host][v1-docker]: you clone into an empty directory. Those pages say the API may still change. Adopting 0.x now probably means a migration later.
- Tests that start real Docker and Podman containers [are run locally before a release, not in CI][local-tests].
- An open report says `run()` with `docker()` and Claude Code [hangs on Docker 29.x][issue-868] (filed against 0.12.0). The runner image currently lists Docker 28.

### Trade-offs

- **Plain CLI step:** fewest dependencies and closest to vendor docs. We would write the loop, idle timeout, output validation and a wrapper per agent.
- **Sandcastle with `noSandbox()`:** what the public examples do. It gives a common interface and structured output, but no extra isolation.
- **Sandcastle with `docker()` on a restricted network:** can fit a default-deny allowlist, but the proxy, network and image are ours. The same setup works without Sandcastle.
- **Keeping the option open:** if workflows only call a script with a ticket file in and commits plus JSON out, Sandcastle can be added or removed behind it.

## Open unknowns

- Whether `docker()` on an internal network with a filtering proxy works end to end on a hosted runner. No public example was found.
- Image build time per run on a standard runner, and how well it caches.
- Whether Antigravity CLI meets the adapter needs in practice (stdin prompt, stream format, login in CI). Only its README and changelog were checked; see [#4](https://github.com/ki-zeitalter/k-bot/issues/4).
- Whether Pi, OpenCode or Copilot perform acceptably with Gemini models and our skills.
- The 1.0 release date and migration path. Neither was found.
- Whether issue 868 still affects 0.20.0.

[sc]: https://github.com/mattpocock/sandcastle/tree/0ac728e7997c806a8c86527ef07e03cb970345c1
[v1]: https://github.com/mattpocock/sandcastle/tree/2463a2fe9ca0ebbf27674a440605a89ecb81bb1c
[no-sandbox]: https://github.com/mattpocock/sandcastle/blob/0ac728e7997c806a8c86527ef07e03cb970345c1/docs/guide/kinds-of-sandbox.md?plain=1#L195
[native]: https://github.com/mattpocock/sandcastle/blob/0ac728e7997c806a8c86527ef07e03cb970345c1/docs/guide/kinds-of-sandbox.md?plain=1#L100
[bwrap-guide]: https://github.com/mattpocock/sandcastle/blob/0ac728e7997c806a8c86527ef07e03cb970345c1/docs/guide/guide-bwrap.md?plain=1#L31
[isolated]: https://github.com/mattpocock/sandcastle/blob/0ac728e7997c806a8c86527ef07e03cb970345c1/docs/guide/kinds-of-sandbox.md#isolated-sandbox-provider
[ci-boundary]: https://github.com/mattpocock/sandcastle/blob/0ac728e7997c806a8c86527ef07e03cb970345c1/docs/guide/kinds-of-sandbox.md?plain=1#L178
[containment]: https://github.com/mattpocock/sandcastle/blob/0ac728e7997c806a8c86527ef07e03cb970345c1/docs/guide/kinds-of-sandbox.md?plain=1#L203
[nested]: https://github.com/mattpocock/sandcastle/blob/0ac728e7997c806a8c86527ef07e03cb970345c1/docs/guide/kinds-of-sandbox.md#native-sandbox-provider
[docker-network]: https://github.com/mattpocock/sandcastle/blob/0ac728e7997c806a8c86527ef07e03cb970345c1/docs/guide/sandboxes-docker.md?plain=1#L89
[vercel-net]: https://github.com/mattpocock/sandcastle/blob/0ac728e7997c806a8c86527ef07e03cb970345c1/docs/guide/sandboxes-vercel.md?plain=1#L105
[cc-net]: https://github.com/mattpocock/sandcastle/blob/0ac728e7997c806a8c86527ef07e03cb970345c1/src/generated/claudeCodeConfig.ts#L2226
[env]: https://github.com/mattpocock/sandcastle/blob/0ac728e7997c806a8c86527ef07e03cb970345c1/docs/guide/pieces-of-a-run.md#agent-logins-and-env
[agents]: https://github.com/mattpocock/sandcastle/blob/0ac728e7997c806a8c86527ef07e03cb970345c1/docs/guide/agent-providers.md
[shell-expr]: https://github.com/mattpocock/sandcastle/blob/0ac728e7997c806a8c86527ef07e03cb970345c1/docs/guide/prompts.md?plain=1#L91-L103
[branches]: https://github.com/mattpocock/sandcastle/blob/0ac728e7997c806a8c86527ef07e03cb970345c1/docs/guide/where-commits-land.md#branch-strategy
[git-ro]: https://github.com/mattpocock/sandcastle/blob/0ac728e7997c806a8c86527ef07e03cb970345c1/docs/guide/where-commits-land.md#worktree
[run-result]: https://github.com/mattpocock/sandcastle/blob/0ac728e7997c806a8c86527ef07e03cb970345c1/docs/guide/run.md#runresult
[run-opts]: https://github.com/mattpocock/sandcastle/blob/0ac728e7997c806a8c86527ef07e03cb970345c1/docs/guide/run.md?plain=1#L111-L114
[signal]: https://github.com/mattpocock/sandcastle/blob/0ac728e7997c806a8c86527ef07e03cb970345c1/docs/guide/loops-tasks-and-timeouts.md#completion-signal
[cancel]: https://github.com/mattpocock/sandcastle/blob/0ac728e7997c806a8c86527ef07e03cb970345c1/docs/guide/loops-tasks-and-timeouts.md#idle-timeout
[cc-opts]: https://github.com/mattpocock/sandcastle/blob/0ac728e7997c806a8c86527ef07e03cb970345c1/docs/guide/agent-provider-api.md#claudecodeoptions
[cc-limits]: https://github.com/mattpocock/sandcastle/blob/0ac728e7997c806a8c86527ef07e03cb970345c1/docs/guide/agent-provider-api.md?plain=1#L144
[no-retry]: https://github.com/mattpocock/sandcastle/blob/0ac728e7997c806a8c86527ef07e03cb970345c1/.out-of-scope/provider-error-retry.md
[output]: https://github.com/mattpocock/sandcastle/blob/0ac728e7997c806a8c86527ef07e03cb970345c1/docs/guide/sessions-and-structured-output.md#structured-output
[issue-513]: https://github.com/mattpocock/sandcastle/issues/513
[pr-579]: https://github.com/mattpocock/sandcastle/pull/579
[issue-868]: https://github.com/mattpocock/sandcastle/issues/868
[oos]: https://github.com/mattpocock/sandcastle/blob/0ac728e7997c806a8c86527ef07e03cb970345c1/.out-of-scope/built-in-agent-providers.md
[community]: https://github.com/mattpocock/sandcastle/blob/0ac728e7997c806a8c86527ef07e03cb970345c1/docs/guide/community-providers.md
[provider-iface]: https://github.com/mattpocock/sandcastle/blob/0ac728e7997c806a8c86527ef07e03cb970345c1/src/AgentProvider.ts#L521-L536
[provider-check]: https://github.com/mattpocock/sandcastle/blob/0ac728e7997c806a8c86527ef07e03cb970345c1/docs/agents/adding-an-agent-provider.md
[init]: https://github.com/mattpocock/sandcastle/blob/0ac728e7997c806a8c86527ef07e03cb970345c1/docs/guide/cli.md#sandcastle-init
[sc-wf]: https://github.com/mattpocock/sandcastle/blob/0ac728e7997c806a8c86527ef07e03cb970345c1/.github/workflows/agent-implement.yml
[sc-ts]: https://github.com/mattpocock/sandcastle/blob/0ac728e7997c806a8c86527ef07e03cb970345c1/.sandcastle/agent-workflows/implement/implement.ts
[changelog]: https://github.com/mattpocock/sandcastle/blob/0ac728e7997c806a8c86527ef07e03cb970345c1/CHANGELOG.md
[cl-066]: https://github.com/mattpocock/sandcastle/blob/0ac728e7997c806a8c86527ef07e03cb970345c1/CHANGELOG.md?plain=1#L362
[cl-019]: https://github.com/mattpocock/sandcastle/blob/0ac728e7997c806a8c86527ef07e03cb970345c1/CHANGELOG.md?plain=1#L66
[local-tests]: https://github.com/mattpocock/sandcastle/blob/0ac728e7997c806a8c86527ef07e03cb970345c1/docs/agents/releasing.md?plain=1#L18
[v1-wf]: https://github.com/mattpocock/sandcastle/blob/2463a2fe9ca0ebbf27674a440605a89ecb81bb1c/.github/workflows/agent-implement.yml#L136-L147
[v1-docker]: https://github.com/mattpocock/sandcastle/blob/2463a2fe9ca0ebbf27674a440605a89ecb81bb1c/docs/v1/docker.md
[co-wf]: https://github.com/ai-hero-dev/cohort-005-project/blob/8ffac241583c23b6f11625531d7ec6a4d46d1b52/.github/workflows/agent-implement.yml
[not-a-wall]: https://github.com/ai-hero-dev/cohort-005-project/blob/8ffac241583c23b6f11625531d7ec6a4d46d1b52/.github/workflows/agent-implement.yml#L47-L59
[co-filter]: https://github.com/ai-hero-dev/cohort-005-project/blob/8ffac241583c23b6f11625531d7ec6a4d46d1b52/.github/workflows/agent-implement.yml#L189-L200
[co-explore]: https://github.com/ai-hero-dev/cohort-005-project/blob/8ffac241583c23b6f11625531d7ec6a4d46d1b52/.github/workflows/agent-explore.yml
[co-key]: https://github.com/ai-hero-dev/cohort-005-project/blob/8ffac241583c23b6f11625531d7ec6a4d46d1b52/.sandcastle/agent-workflows/shared/common.ts
[co-ts]: https://github.com/ai-hero-dev/cohort-005-project/blob/8ffac241583c23b6f11625531d7ec6a4d46d1b52/.sandcastle/agent-workflows/implement/implement.ts
[npm]: https://registry.npmjs.org/@ai-hero%2fsandcastle
[cc-cli]: https://code.claude.com/docs/en/cli-reference.md
[cca-action]: https://github.com/anthropics/claude-code-action/blob/a1c1ca95b1c7d4bc259239f197fef687e3c00ebf/action.yml
[gh-sudo]: https://github.com/github/docs/blob/4810584fb4e8cbac9a162cda0bdcad0b35de0dea/content/actions/reference/runners/github-hosted-runners.md?plain=1#L80
[gh-token]: https://github.com/github/docs/blob/4810584fb4e8cbac9a162cda0bdcad0b35de0dea/data/reusables/actions/actions-do-not-trigger-workflows.md
[gh-roles]: https://github.com/github/docs/blob/4810584fb4e8cbac9a162cda0bdcad0b35de0dea/data/tables/repository-roles.yml#L62-L63
[runner-image]: https://github.com/actions/runner-images/blob/21e90020d532b119cd1785586e036ba5e1e6f539/images/ubuntu/Ubuntu2404-Readme.md
[docker-internal]: https://github.com/docker/docs/blob/5103ce13ce3cd0bf242f0bc278d2fe2f50e21e60/data/cli/engine/docker_network_create.yaml#L347-L353
[pi-gemini]: https://github.com/earendil-works/pi/blob/f925ebc1f8d8ed718a105937e4647ceff3642ac2/packages/coding-agent/docs/providers.md?plain=1#L40
[oc-gemini]: https://github.com/anomalyco/opencode/blob/990ce89a6a615c017e76714a9612e4e5ae9bcf53/packages/ai/src/providers/google.ts#L33
[copilot-gemini]: https://github.com/github/docs/blob/4810584fb4e8cbac9a162cda0bdcad0b35de0dea/data/tables/copilot/model-supported-clients.yml
[agy-changelog]: https://github.com/google-antigravity/antigravity-cli/blob/d7c413c43d8e5c2f995c7e4181aa473fb46fc652/CHANGELOG.md
