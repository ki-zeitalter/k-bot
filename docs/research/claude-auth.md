# Claude authentication, spend limits and run controls for unattended runs

Research for [#3](https://github.com/ki-zeitalter/k-bot/issues/3), read on 2026-12-25 against Claude Code 2.1.358 and `claude-code-action` at commit [`a1c1ca9`](https://github.com/anthropics/claude-code-action/tree/a1c1ca95b1c7d4bc259239f197fef687e3c00ebf). Nothing was run against a paid account. This note lists facts and trade-offs; the choice is left to a human.

## Short answer

- **Authentication**: Anthropic documents three first-party ways to run Claude Code in GitHub Actions: an API key, a subscription token from `claude setup-token`, and workload identity federation (WIF). API key and WIF bill the Claude Console organization. The subscription token uses one person's plan.
- **Permission**: API key and WIF are the clear cases. The subscription token is documented for CI, but the terms around it are narrower (see [Terms](#terms)).
- **Spend**: hard monthly limits exist for the Console organization and for each workspace. Per run there is `--max-budget-usd`, which is an estimate that can be overshot, and `--max-turns`. Neither has a default.
- **Controls**: `--permission-mode dontAsk` plus a narrow allowlist is the documented mode for locked-down CI. `claude-code-action` instead defaults to `auto` mode, where `--allowedTools` is not a strict list.
- **Not covered**: none of these controls is a network boundary. The default-deny allowlist has to come from the runner or a container.

## 1. Ways to authenticate

| | API key | Subscription token | WIF |
| - | - | - | - |
| Action input | `anthropic_api_key` | `claude_code_oauth_token` | `anthropic_federation_rule_id` and `anthropic_organization_id` |
| Stored GitHub secret | Yes | Yes | None; the inputs are identifiers |
| Lifetime | Set at creation, may be "never" | One year | 60 s to 24 h, 1 h by default |
| Billed to | Console organization | The person's plan | Console organization |
| Workspace spend limit applies | Yes | No | Yes |
| Works with `--bare` | Yes | No | No |
| Setup needs | Permission to create a key | A paid plan and a browser login | Organization admin |

Sources: [action setup guide](https://github.com/anthropics/claude-code-action/blob/a1c1ca95b1c7d4bc259239f197fef687e3c00ebf/docs/setup.md), [Claude Code authentication](https://code.claude.com/docs/en/authentication), [API keys](https://platform.claude.com/docs/en/manage-claude/api-keys), [WIF](https://platform.claude.com/docs/en/manage-claude/workload-identity-federation).

Amazon Bedrock, Google Cloud and Microsoft Foundry are also supported, through their own OIDC federation ([GitHub Actions docs](https://code.claude.com/docs/en/github-actions#use-a-cloud-provider)). They were not researched further.

### API key

- For shared or unattended workloads that must use a key, Anthropic recommends a service account key, which keeps working when a person leaves. Only organization admins can create one ([API keys](https://platform.claude.com/docs/en/manage-claude/api-keys#key-types)).
- A key can be scoped to one workspace and given an expiry. The expiry cannot be changed later ([API keys](https://platform.claude.com/docs/en/manage-claude/api-keys#key-expiration)).
- With `claude -p`, `ANTHROPIC_API_KEY` is always used when present. It outranks both the subscription token and WIF ([precedence](https://code.claude.com/docs/en/authentication#authentication-precedence)).

### Subscription token

- Anthropic describes `claude setup-token` as being for "CI pipelines, scripts, or other environments where interactive browser login isn't available" ([authentication](https://code.claude.com/docs/en/authentication#generate-a-long-lived-token)).
- For a secret shared across repositories, Anthropic says to avoid it, because it is tied to the person who created it ([GitHub Actions docs](https://code.claude.com/docs/en/github-actions#set-up-for-an-organization)).
- Usage counts against the plan's normal limits. A separate Agent SDK allowance announced earlier was paused on 2026-06-15 ([Help Center](https://support.claude.com/en/articles/15036540-use-the-claude-agent-sdk-with-your-claude-plan)).

### Workload identity federation

- The job needs `id-token: write`. The action fetches GitHub's identity token and refreshes it every four minutes during a run ([source](https://github.com/anthropics/claude-code-action/blob/a1c1ca95b1c7d4bc259239f197fef687e3c00ebf/base-action/src/workload-identity.ts)).
- If an API key or subscription token is also set, the action ignores WIF and logs a warning (same source).
- The rule must be narrow. Anthropic warns that an organization-wide `repo:your-org/*` rule with no `ref` constraint also matches runs triggered by fork pull requests, so an outsider could obtain a token. It suggests pinning the repository, a protected branch, or a GitHub environment ([WIF with GitHub Actions](https://platform.claude.com/docs/en/manage-claude/wif-providers/github-actions#restrict-which-workflows-can-authenticate)).
- Pull request runs carry the subject `repo:<owner>/<repo>:pull_request`, so a rule pinned to `main` rejects them (same page). This matters for a review run triggered by `pull_request`.

### `--bare`

Bare mode skips the repository's hooks, skills and `CLAUDE.md`, and accepts only an API key or `apiKeyHelper` among the first-party credentials. Anthropic says it "will become the default for `-p` in a future release" ([headless docs](https://code.claude.com/docs/en/headless#start-faster-with-bare-mode)). Runs using WIF or a subscription token would be affected by that change.

### Terms

- **Which terms apply**: Commercial Terms for Team, Enterprise and API users; Consumer Terms for Free, Pro, Max and Ultra ([legal and compliance](https://code.claude.com/docs/en/legal-and-compliance)).
- **Automation under the Consumer Terms**: access "through automated or non-human means" is prohibited "except when you are accessing our Services via an Anthropic API Key or where we otherwise explicitly permit it" ([Consumer Terms](https://www.anthropic.com/legal/consumer-terms), effective 2025-10-08). *Inference*: the CI documentation above looks like such explicit permission, but no source says so directly.
- **Expected use of plans**: advertised limits "assume ordinary, individual usage". Subscription login may not be used to serve requests on behalf of a developer's own users ([legal and compliance](https://code.claude.com/docs/en/legal-and-compliance#authentication-and-credential-use)). Whether a run started by the owner on a stranger's ticket falls under this is not addressed.
- **Non-commercial use**: the version of the Consumer Terms served during this research (for the EEA and Switzerland) also bars "any commercial or business purposes".
- **API keys**: customers may keep their own key in a secrets manager for their own authorized users, provided usage is billed to the key's owner and not resold ([legal and compliance](https://code.claude.com/docs/en/legal-and-compliance#authentication-and-credential-use)). Whether a given project may use a given organization's key is up to that organization.

## 2. Spend limits

| Level | Control | Strength |
| - | - | - |
| Organization | Tier cap, plus an own lower monthly limit | Requests are refused until the next month or until the limit is raised |
| Workspace | Monthly spend limit, and per-model rate limits | Same, for that workspace only |
| Subscription | Plan limits; optional usage credits with a monthly cap | Stops at the plan limit if usage credits are off |
| Run | `--max-budget-usd` | Client-side estimate, can be overshot |
| Run | `--max-turns` | Exact count, only loosely related to cost |
| Job | `timeout-minutes`, `concurrency` | Enforced by GitHub, limits time and parallelism, not cost |

- **Organization**: the Start, Build and Scale tiers have monthly caps, and a lower limit can be set in the Console. A self-set limit returns HTTP 400; the tier cap returns 429 without `retry-after` ([rate limits](https://platform.claude.com/docs/en/api/rate-limits#spend-limits)).
- **Workspace**: a limit can only be lower than the organization's. On the default workspace, a limit may miss some usage, so a dedicated workspace is the cleaner boundary ([workspaces](https://platform.claude.com/docs/en/manage-claude/workspaces#workspace-limits)).
- **No per-key spend limit was found** in the pages read. *Inference*: capping the factory separately needs its own workspace.
- **Subscription**: with usage credits off, work stops at the plan limit. With them on, extra use is billed at API rates up to a monthly cap ([Help Center](https://support.claude.com/en/articles/12429409-manage-usage-credits-for-paid-claude-plans)). Runs share the plan limits with the owner's interactive use.
- **Plan API credits**: the monthly API credits in Max, Ultra and Team plans do not cover `claude-code-action`. They do cover `claude -p` with a key from the linked Console organization ([Help Center](https://support.claude.com/en/articles/17154008-monthly-api-credits-for-max-ultra-and-team-plans)).
- **`--max-budget-usd`**: checked after each response. Spend can pass the cap by one response plus whatever running subagents still use. Subagents count toward it, but earlier runs restored with `--resume` do not ([budget headroom](https://code.claude.com/docs/en/agent-sdk/agent-loop#budget-headroom), [CLI reference](https://code.claude.com/docs/en/cli-reference#cli-flags)). A rework loop therefore needs its own limit on the number of runs.
- **`--max-turns`**: no limit by default. It is missing from `claude --help` in 2.1.358 but is in the [CLI reference](https://code.claude.com/docs/en/cli-reference#cli-flags).
- **Detecting a stop**: the JSON result has subtype `error_max_turns` or `error_max_budget_usd`. A run ended by an API error can still say `success`, so `is_error` must be checked too ([agent loop](https://code.claude.com/docs/en/agent-sdk/agent-loop#handle-the-result)).
- **Passing the flags**: the action takes both limits through `claude_args`; its old `max_turns` and `timeout_minutes` inputs are gone ([migration guide](https://github.com/anthropics/claude-code-action/blob/a1c1ca95b1c7d4bc259239f197fef687e3c00ebf/docs/migration-guide.md)).

## 3. Controls on an unattended run

### Permission modes

| Mode | Effect in `claude -p` |
| - | - |
| `default` (Manual) | The `-p` default. Calls that need approval are denied |
| `dontAsk` | Only reads and pre-approved tools run; documented for "locked-down CI and scripts" |
| `acceptEdits` | Also allows file edits and common file commands |
| `auto` | A classifier model decides on calls that no rule covers |
| `bypassPermissions` | Almost everything runs; only for isolated containers or VMs, and refused as root |

Source: [permission modes](https://code.claude.com/docs/en/permission-modes).

- **The action differs from the CLI**: it runs in `auto` mode by default. Anthropic says to opt out "if your workflow relies on `--allowedTools` as a strict list" ([action usage](https://github.com/anthropics/claude-code-action/blob/a1c1ca95b1c7d4bc259239f197fef687e3c00ebf/docs/usage.md#permission-mode)).
- **No one to ask**: `--permission-prompts none` denies anything that would prompt and removes tools that need a human answer, such as `AskUserQuestion` ([headless docs](https://code.claude.com/docs/en/headless#turn-off-permission-prompts-in-unattended-runs)).

### Tool rules

- Deny rules win over allow rules and apply in every mode, including `bypassPermissions` ([permissions](https://code.claude.com/docs/en/permissions#manage-permissions), [permission modes](https://code.claude.com/docs/en/permission-modes)).
- Bash rules match command text and can be sidestepped. `Bash(curl *)` does not match `/usr/bin/curl` or `sh -c 'curl …'` ([permissions](https://code.claude.com/docs/en/permissions#bash-rule-limits)).
- `--tools` limits which built-in tools exist at all. `--restricted` removes command execution and WebFetch and ignores the repository's settings files (`claude --help`, 2.1.358). Such a mode could suit a run that only reads and comments.
- Anthropic states that Bash sandboxing "isn't a security boundary" and points to a container or VM instead ([sandboxing](https://code.claude.com/docs/en/sandboxing)).

### Who can trigger, and untrusted text

- The action requires the triggering user to have **write access**, not to be the code owner. It rejects bots unless they are listed in `allowed_bots` ([security](https://github.com/anthropics/claude-code-action/blob/a1c1ca95b1c7d4bc259239f197fef687e3c00ebf/docs/security.md)). An owner-only rule needs an extra check in the workflow.
- When a maintainer labels a stranger's issue, Claude still reads that issue's text. Anthropic advises reviewing it first (same source).
- Pull requests from forks are skipped by default (same source).
- `claude-code-base-action` has none of these checks (same source). Calling `claude -p` directly does not involve the action, so the workflow would have to supply them.

### Protecting the credential

- `CLAUDE_CODE_SUBPROCESS_ENV_SCRUB=1` strips credentials from commands Claude starts, but leaves GitHub tokens in place. The action sets it only when `allowed_non_write_users` is used ([environment variables](https://code.claude.com/docs/en/env-vars#what-the-subprocess-environment-scrub-removes)).
- The action hides full output by default. `show_full_output` would publish tool results, possibly with secrets, in the public log ([`action.yml`](https://github.com/anthropics/claude-code-action/blob/a1c1ca95b1c7d4bc259239f197fef687e3c00ebf/action.yml)).

## 4. Trade-offs

- **API key**: simplest, and works in every mode. The cost is a long-lived secret that must be rotated and could leak.
- **WIF**: no stored secret, and the same workspace limits. The cost is admin setup, a carefully scoped rule, and no `--bare`.
- **Subscription token**: no per-token bill. The cost is a one-year personal credential, limits shared with interactive use, no workspace cap, and less clear terms.
- **Action or plain CLI**: the action brings trigger checks, fork handling and WIF token refresh, but is Claude-specific. A plain `claude -p` step is easier to swap for another vendor's agent, but the workflow must rebuild those checks.

## 5. Open unknowns

- Does Anthropic consider factory runs on a personal plan "ordinary, individual usage"? The docs send such questions to sales.
- How far can spend pass an organization or workspace limit while requests are in flight? No figure was found.
- Which `sub` and `ref` values do label-triggered `issues` runs carry? GitHub's documentation was unreachable, so check a real token before writing a WIF rule.
- What do typical explore, implement and review runs cost? Per-run limits need measured values.
- When will `--bare` become the default for `-p`, and will it then accept WIF? No date was found.
- Do skills work under `--bare`? `claude --help` says they still resolve by `/name`; the headless docs say discovery is skipped except for `--add-dir` folders. Untested.

**Verification limits**: Help Center statements were read through a summarizing fetch tool, not as raw text. The GitHub behaviour of `timeout-minutes` and `concurrency` was not checked at GitHub's own docs.
