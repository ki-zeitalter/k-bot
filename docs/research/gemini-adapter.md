# Facts for a Gemini adapter in the software factory

Follows [gemini-agents.md](gemini-agents.md), which compares the products and covers the terms for personal subscriptions. This file settles what a spec for an adapter around `agy -p` with a paid Gemini API key needs. Checked on 2026-12-26 against `agy` 1.6.4.

**How claims are marked.** GitHub sources were read directly. **[search]** means the claim comes from a search summary of the linked page, because Google's sites were not reachable. **[report]** means a user reported it in an issue and Google has not confirmed it there. These sections were written before anything was run. A [trial](#trial-on-2026-12-26) followed on the same day; where they differ, the trial counts.

## Short answer

`agy` can do the job, but it fails one hard need by itself: **it has no spend limit per run.** The adapter has to add one. Three more points shape the spec:

1. **Best fit: a small relay inside the adapter.** `agy` can send its model calls to another address. A relay on `127.0.0.1` could add the real key, count tokens, refuse calls above the limit and refuse web searches. It would address spend, key handling and web search together. This is a proposal, not a tested design.
2. **The firewall gets weaker with Gemini.** It filters by IP address, and the Gemini API shares its addresses with many other Google services, including telemetry and Gmail's API.
3. **Do not trust `SUCCESS`.** `agy` can report it after refused tool calls or with work unfinished. The factory's rule that only a valid result file and commits count is the right protection.
4. **Long runs may break.** An open report describes 3 of 5 long API key runs failing mid-way. Only a trial can tell whether this affects us.

OpenCode and Pi have no spend limit in money either. Pi is the better fallback: it is open source and its hook can remove the key from commands.

## 1. Spend

### Per run

- **No limit exists in `agy`.** The documented flags include only a time limit, `--print-timeout` ([headless docs](https://antigravity.google/docs/cli/headless/) **[search]**). A request for hard budgets is open without a staff reply ([#750](https://github.com/google-antigravity/antigravity-cli/issues/750)), and the changelog up to 1.6.4 names no such option.
- **Tokens are reported, money is not.** `json` and `stream-json` carry a usage object ([1.1.8](https://github.com/google-antigravity/antigravity-cli/blob/d7c413c43d8e5c2f995c7e4181aa473fb46fc652/CHANGELOG.md#L1940)). Its fields are `input_tokens`, `output_tokens`, `thinking_tokens`, `cache_read_tokens` and `total_tokens`; steps have it only "when known" ([headless docs](https://antigravity.google/docs/cli/headless/) **[search]**). The status line's cost field is missing in API key mode ([#1674](https://github.com/google-antigravity/antigravity-cli/issues/1674) **[report]**).
- **It is not settled whether the usage includes sub-agents.** A fix in 1.5.22 added workflow agents to the totals ([changelog](https://github.com/google-antigravity/antigravity-cli/blob/d7c413c43d8e5c2f995c7e4181aa473fb46fc652/CHANGELOG.md#L703)); nothing found says the same for ordinary sub-agents.

So a limit in dollars needs a price table of our own. There are three ways to enforce it:

| Way                                                            | For                                                                                                                                                                                               | Against                                                                                                                                                        |
| -------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Adapter adds up `stream-json` usage and stops `agy`            | Least code                                                                                                                                                                                        | Usage may be incomplete. The stream can stall while a command hangs ([#2541](https://github.com/google-antigravity/antigravity-cli/issues/2541) **[report]**). |
| Relay on `127.0.0.1` counts the usage in the API's own answers | Sees every call sent through it, also from sub-agents                                                                                                                                             | One more component to write and test                                                                                                                           |
| Antigravity SDK instead of the CLI                             | Has built-in limits for calls and tokens ([source](https://github.com/google-antigravity/antigravity-sdk-python/blob/97c5c53d0741c601ea8c2401497cad3b5ee8dc98/google/antigravity/types.py#L1343)) | Python; no limit in dollars; input and total limits leave out cached tokens, which still cost money                                                            |

The first two can overshoot by the calls already running, like the Claude adapter today.

The relay is plausible because `GOOGLE_GEMINI_BASE_URL` sets another endpoint ([1.1.13](https://github.com/google-antigravity/antigravity-cli/blob/d7c413c43d8e5c2f995c7e4181aa473fb46fc652/CHANGELOG.md#L1827)). Users have pointed it at a local HTTP server with a dummy key ([#2497](https://github.com/google-antigravity/antigravity-cli/issues/2497) **[report]**), and web search went through it too ([#2154](https://github.com/google-antigravity/antigravity-cli/issues/2154) **[report]**).

### Per month

From Google's [billing page](https://ai.google.dev/gemini-api/docs/billing) **[search]**:

- **Project cap:** set by the owner in AI Studio. It is experimental and works with a delay of about 10 minutes, so spending can pass it.
- **Billing account cap:** set by Google per tier, 250 USD a month in tier 1. Reaching it stops all projects of that account.
- **Prepaid credit:** the default for new users. At zero, all keys of the account stop, also with a delay of about 10 minutes. A forum reply recommends leaving automatic reload off to get a ceiling.

`agy` stops at once when a cap or the credit is used up ([1.2.12](https://github.com/google-antigravity/antigravity-cli/blob/d7c413c43d8e5c2f995c7e4181aa473fb46fc652/CHANGELOG.md#L1457), [1.5.10](https://github.com/google-antigravity/antigravity-cli/blob/d7c413c43d8e5c2f995c7e4181aa473fb46fc652/CHANGELOG.md#L915)).

**Suggestion:** a project used only by the factory, with a project cap, plus prepaid credit without reload. Neither is an exact limit; together they bound the damage.

## 2. Hosts, updates, telemetry and web tools

**Hosts.** No official list for API key mode was found. Google's [networking page](https://antigravity.google/docs/business/networking/) **[search]** covers business sign-in.

| Purpose                    | Host                                                                                                                                                                             | Needed?            |
| -------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------ |
| Model calls and web search | `generativelanguage.googleapis.com` (implied by [#2154](https://github.com/google-antigravity/antigravity-cli/issues/2154))                                                      | Yes                |
| Telemetry                  | `play.googleapis.com` ([staff](https://github.com/google-antigravity/antigravity-cli/issues/2476#issuecomment-7629585354))                                                       | No                 |
| Updates                    | `antigravity-cli-auto-updater-974169037036.us-central1.run.app`, `storage.googleapis.com` ([networking page](https://antigravity.google/docs/business/networking/) **[search]**) | No                 |
| Account services           | `daily-cloudcode-pa.googleapis.com` and others, seen with a Google login                                                                                                         | Unknown with a key |

**Shared addresses.** On 2026-12-26, DNS in our container gave the same eight addresses for `generativelanguage`, `play`, `www`, `gmail`, `firebasestorage` and `cloudcode-pa` under `googleapis.com`. `firewall.sh` allows addresses, not names. Allowing the Gemini API therefore also opens these services, and a manipulated agent with someone else's Google token could send data there. ADR 0003 accepts this kind of gap, but here it is much wider than with Anthropic. `storage.googleapis.com` had other addresses, so the check in `verify.sh` should still pass. Addresses can change.

**Updates** can be turned off with `AGY_CLI_DISABLE_AUTO_UPDATE=true` ([1.6.2](https://github.com/google-antigravity/antigravity-cli/blob/d7c413c43d8e5c2f995c7e4181aa473fb46fc652/CHANGELOG.md#L185)). A read-only program folder has the same effect ([staff](https://github.com/google-antigravity/antigravity-cli/issues/1080#issuecomment-5787222210)). Use both.

**Telemetry** cannot be turned off for `agy -p`. The account setting only removes content from the events, and staff confirm there is no setting or variable for it ([#2476](https://github.com/google-antigravity/antigravity-cli/issues/2476#issuecomment-7629585354)). Because of the shared addresses, our firewall would probably let it through. Whether events contain prompts in API key mode is unknown. If telemetry is blocked, exit may take up to 5 seconds longer ([#2425](https://github.com/google-antigravity/antigravity-cli/issues/2425) **[report]**).

**Web tools** have no reliable switch:

- `disabledTools` and deny rules did not remove `search_web`. A `PreToolUse` hook did, in 1.5.21 ([#296](https://github.com/google-antigravity/antigravity-cli/issues/296#issuecomment-7342749319) **[report]**).
- Hooks silently did nothing in API key mode in 1.4.3 and 1.4.4 ([#893](https://github.com/google-antigravity/antigravity-cli/issues/893) **[report]**, still open), and since 1.5.25 a hook that fails lets the call pass ([changelog](https://github.com/google-antigravity/antigravity-cli/blob/d7c413c43d8e5c2f995c7e4181aa473fb46fc652/CHANGELOG.md#L592)).
- A custom agent with a `tools` list is what staff suggest ([#2690](https://github.com/google-antigravity/antigravity-cli/issues/2690#issuecomment-7857153759)). A user confirmed on 1.6.1 that an empty list removed the built-in tools. On 1.5.3, file tools missing from a longer list still worked ([#1473](https://github.com/google-antigravity/antigravity-cli/issues/1473) **[report]**), so test this.
- Search runs on Google's side, so the firewall cannot stop it. A relay could refuse requests that contain the search tool.

## 3. Key and terms

- **Which key.** AI Studio has issued only "auth keys" since 2026-05-28. They belong to a service account and reach only the Gemini API by default ([key docs](https://ai.google.dev/gemini-api/docs/api-key) **[search]**). Create one in the factory's own project; no further restriction to the API is needed.
- **Older standard keys** must be restricted to the Gemini API. An older copy of the docs set a cutoff for all of them in September 2026; whether it took effect is unclear. Do not use one.
- **Limit by IP address:** nothing found for auth keys. Hosted runners have changing addresses anyway.
- **Data.** On the paid tier, Google does not use prompts and answers to improve products ([terms](https://ai.google.dev/gemini-api/terms) **[search]**). They are kept for 55 days to detect abuse ([usage policies](https://ai.google.dev/gemini-api/docs/usage-policies) **[search]**). A project counts as paid once it has active billing.
- **EEA.** Free use there gets the paid tier's data protection, and apps offered to users there must use the paid tier ([terms](https://ai.google.dev/gemini-api/terms) **[search]**). With a paid key, neither changes anything for us.
- **Unattended runs.** Nothing found forbids them. Google calls API key mode "ideal for headless runs and CI pipelines" ([docs](https://antigravity.google/docs/gemini-api/) **[search]**), and staff ask for a key in webhook-triggered runs ([#2301](https://github.com/google-antigravity/antigravity-cli/issues/2301#issuecomment-7595952362)).
- **Private account.** The terms address developers acting "for professional or business purposes, not for consumer use" and require an age of 18 ([terms](https://ai.google.dev/gemini-api/terms) **[search]**). A private Google account was not found to be excluded, but the code owner should read this clause.

## 4. Unattended permissions

**Settings when the container is the sandbox.** Staff say to run without `--sandbox` and with `"enableTerminalSandbox": false` in that case ([#2575](https://github.com/google-antigravity/antigravity-cli/issues/2575#issuecomment-7748639229)). Together with the permission bypass:

```json
{
  "modelProvider": "gemini",
  "enableTerminalSandbox": false,
  "agentMode": ""
}
```

```text
agy --dangerously-skip-permissions --output-format stream-json --model <id> -p <prompt>
```

- The file is `~/.gemini/antigravity-cli/settings.json`. `"agentMode": ""` avoids Auto mode, the default since [1.5.7](https://github.com/google-antigravity/antigravity-cli/blob/d7c413c43d8e5c2f995c7e4181aa473fb46fc652/CHANGELOG.md#L992), in which a second model call reviews some commands.
- Even with the bypass, a built-in list of commands stays blocked ([1.5.2](https://github.com/google-antigravity/antigravity-cli/blob/d7c413c43d8e5c2f995c7e4181aa473fb46fc652/CHANGELOG.md#L1076)). Its content was not found.
- The prompt must be an argument: with a prompt flag, `agy` does not read stdin ([1.1.1](https://github.com/google-antigravity/antigravity-cli/blob/d7c413c43d8e5c2f995c7e4181aa473fb46fc652/CHANGELOG.md#L2036)).

**Nested sandbox: no.** Staff confirm that it cannot start in an unprivileged Docker container with Docker's normal protection of `/proc`. With `--sandbox`, commands then run unprotected and without a visible warning ([#2575](https://github.com/google-antigravity/antigravity-cli/issues/2575#issuecomment-7748639229)).

**Refused tool calls** do not change the exit code ([1.1.20](https://github.com/google-antigravity/antigravity-cli/blob/d7c413c43d8e5c2f995c7e4181aa473fb46fc652/CHANGELOG.md#L1736)). They are listed as `denied_actions` in the JSON result ([1.1.27](https://github.com/google-antigravity/antigravity-cli/blob/d7c413c43d8e5c2f995c7e4181aa473fb46fc652/CHANGELOG.md#L1645)). A refusal can end the turn with an empty answer and `SUCCESS` ([#794](https://github.com/google-antigravity/antigravity-cli/issues/794) **[report]**, last seen on 1.5.25).

**Runs that end too early or not at all:**

- Slow commands go to the background, and a turn could end while one was running ([#1044](https://github.com/google-antigravity/antigravity-cli/issues/1044) **[report]**). Since 1.5.0, `agy` waits for background tasks without a limit ([changelog](https://github.com/google-antigravity/antigravity-cli/blob/d7c413c43d8e5c2f995c7e4181aa473fb46fc652/CHANGELOG.md#L1114)).
- That wait can hang forever; seen in a Docker container after a test suite and again on 1.6.1 ([#2541](https://github.com/google-antigravity/antigravity-cli/issues/2541) **[report]**). Our `check:all` is such a slow command.
- With a key and `gemini-4-hydrogen`, 3 of 5 long runs failed with error 400 after 110 to 165 tool calls on 1.5.22 ([#2204](https://github.com/google-antigravity/antigravity-cli/issues/2204) **[report]**, no reply).

**Rule for the adapter:** report `done` only if the exit code is 0, the last `result` event says `SUCCESS`, and it has no `finished_reason` (set when a turn ends early, [1.4.11](https://github.com/google-antigravity/antigravity-cli/blob/d7c413c43d8e5c2f995c7e4181aa473fb46fc652/CHANGELOG.md#L1132)). Log the number of `denied_actions`. The run script then still requires a valid result file and commits.

## 5. Keeping the key from commands

- **`agy` is not known to remove it.** No setting or changelog entry was found. For the SDK, Google documents that commands can read an exported `GEMINI_API_KEY` ([SDK authentication](https://antigravity.google/docs/sdk/authentication/) **[search]**). Assume the same for the CLI.
- **There is no equivalent of Claude Code's shell prefix.** A `PreToolUse` hook can rewrite a command, for example to unset the variable first, but hooks have the weaknesses described in section 2.
- **The relay solves the accidental case.** `agy` and its commands would only see a dummy key.
- **It does not stop a determined agent.** Adapter and agent run as the same user, so the key could be read from `/proc`, as today with Claude. Running the relay as another user would close that gap, but needs a change to `entrypoint.sh`.

## 6. Skills, instructions and sub-agents

- **Skills:** `agy` finds `.agents/skills/<name>/SKILL.md` from the workspace up to the repo root ([skills docs](https://antigravity.google/docs/skills/) **[search]**). Our prompt names the files to read, which works with any agent that can read files.
- **Instruction files:** `AGENTS.md`, `GEMINI.md` and `.agents/rules/*.md` load by themselves ([1.5.32](https://github.com/google-antigravity/antigravity-cli/blob/d7c413c43d8e5c2f995c7e4181aa473fb46fc652/CHANGELOG.md#L340)). `CLAUDE.md` was not found among them. Our repo has none of the three, so nothing has to be stopped today.
- **Turning them off:** `-p` has no flag for it ([staff](https://github.com/google-antigravity/antigravity-cli/issues/2690#issuecomment-7857153759)). A custom agent with `excludeDefaultComponents: true` left out both files in a user's test on 1.6.1 ([#2690](https://github.com/google-antigravity/antigravity-cli/issues/2690#issuecomment-7894393232) **[report]**). It also drops the default prompt, which could make the agent worse at coding.
- **Sub-agents exist:** `invoke_subagent` can nest up to 5 levels ([1.6.4](https://github.com/google-antigravity/antigravity-cli/blob/d7c413c43d8e5c2f995c7e4181aa473fb46fc652/CHANGELOG.md#L13)). A two-axis review should be possible. Results of sub-agents were lost in some headless runs up to 1.4.2 ([#1044](https://github.com/google-antigravity/antigravity-cli/issues/1044) **[report]**). The run prompt already allows doing both reviews without them.

## 7. Pinning and model

**Version.** [Release 1.6.4](https://github.com/google-antigravity/antigravity-cli/releases/tag/1.6.4) has `agy_cli_linux_x64.tar.gz`. GitHub's API reports this SHA-256 for it:

```text
67034c90fbd89a50bf474a1031c2aef8a4af9233ee9bab085a103636cd417ff0
```

Download that file while building the image, compare it with the checksum stored in our repo, and unpack it into a folder that only root can write. GitHub does not mark the release as immutable, so its files could be replaced. The checksum shows that the file has not changed since we pinned it. It does not prove that Google built it: a request for published checksums and signatures is open ([#1097](https://github.com/google-antigravity/antigravity-cli/issues/1097)). The install script always takes the newest version, so avoid it. The download itself was not tried.

**Model.** Prices are per million tokens, input and output ([pricing](https://ai.google.dev/gemini-api/docs/pricing), [models](https://ai.google.dev/gemini-api/docs/models), [Helium](https://blog.google/innovation-and-ai/models-and-research/gemini-models/introducing-gemini-helium/), all **[search]**):

| Model ID            | Google's description       | Price in USD | Note                                                                                                                          |
| ------------------- | -------------------------- | ------------ | ----------------------------------------------------------------------------------------------------------------------------- |
| `gemini-4-carbon`   | Hard software engineering  | 4.00 / 20.00 | Released 2026-11-10                                                                                                           |
| `gemini-4-neon`     | Close to it, faster        | 3.00 / 15.00 | Released 2026-11-18                                                                                                           |
| `gemini-4-hydrogen` | Everyday coding and agents | 1.50 / 7.50  | May be replaced by Helium, according to a forum post                                                                          |
| `gemini-helium`     | High volume, sub-agents    | 1.50 / 7.50  | Missing from `agy` 1.6.1 with a key ([#2708](https://github.com/google-antigravity/antigravity-cli/issues/2708) **[report]**) |

**Suggestion:** start with `gemini-4-carbon`, and compare with `gemini-4-neon` once runs work.

**Stability is low.** No shutdown date is announced for Carbon, Neon or Hydrogen ([deprecations](https://ai.google.dev/gemini-api/docs/deprecations) **[search]**). But `gemini-4-argon` reached `agy`'s API key mode only on 2026-10-20 ([#893](https://github.com/google-antigravity/antigravity-cli/issues/893) dates [1.4.3](https://github.com/google-antigravity/antigravity-cli/blob/d7c413c43d8e5c2f995c7e4181aa473fb46fc652/CHANGELOG.md#L1250)) and has redirected to Carbon since 2026-12-15. `agy` also calls a small Flash-Lite model for web search and some other tasks ([1.5.29](https://github.com/google-antigravity/antigravity-cli/blob/d7c413c43d8e5c2f995c7e4181aa473fb46fc652/CHANGELOG.md#L446)), so a price table needs more than one model.

## 8. Transcript

- **Use `stream-json`, written to the transcript file as it arrives.** It has `init`, `step_update` and `result` events ([1.1.8](https://github.com/google-antigravity/antigravity-cli/blob/d7c413c43d8e5c2f995c7e4181aa473fb46fc652/CHANGELOG.md#L1937)), so a stopped run leaves a transcript too.
- **Long command output is cut** to about 10 KB in the stream and in `transcript_full.jsonl`. The full text is only in `steps/<n>/output.txt` ([#2774](https://github.com/google-antigravity/antigravity-cli/issues/2774) **[report]**). For our purpose the cut version should be enough.
- **More files** are under `~/.gemini/antigravity-cli/brain/<conversation>/.system_generated/`. They vanish with the container unless the adapter copies them.
- Add stderr to the transcript: refusals and `AGY_ERROR` lines appear there ([1.2.6](https://github.com/google-antigravity/antigravity-cli/blob/d7c413c43d8e5c2f995c7e4181aa473fb46fc652/CHANGELOG.md#L1536)).

## OpenCode and Pi with the same key

Judged because `agy` has no spend limit. Read from their docs at the commits used in yesterday's file; "not found" means not found there.

| Question               | OpenCode                                                                                                                                                                           | Pi                                                                                                                                                                                               |
| ---------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| Spend limit            | Not found; only a maximum number of [steps](https://github.com/anomalyco/opencode/blob/990ce89a6a615c017e76714a9612e4e5ae9bcf53/services/site/src/docs/content/agents.mdx)         | Not found, but [JSON events](https://github.com/earendil-works/pi/blob/f925ebc1f8d8ed718a105937e4647ceff3642ac2/packages/coding-agent/docs/json.md) include tokens and cost                      |
| Extra hosts            | Model list from [models.dev](https://github.com/anomalyco/opencode/blob/990ce89a6a615c017e76714a9612e4e5ae9bcf53/services/site/src/docs/content/models.mdx)                        | `pi.dev`; [`PI_OFFLINE`](https://github.com/earendil-works/pi/blob/f925ebc1f8d8ed718a105937e4647ceff3642ac2/packages/coding-agent/docs/environment-variables.md) stops these requests at startup |
| Permissions            | [Rules](https://github.com/anomalyco/opencode/blob/990ce89a6a615c017e76714a9612e4e5ae9bcf53/services/site/src/docs/content/permissions.mdx) per tool                               | [Never asks](https://github.com/earendil-works/pi/blob/f925ebc1f8d8ed718a105937e4647ceff3642ac2/packages/coding-agent/docs/security.md) before tool calls                                        |
| Key kept from commands | Not found                                                                                                                                                                          | An extension can change the [environment of commands](https://github.com/earendil-works/pi/blob/f925ebc1f8d8ed718a105937e4647ceff3642ac2/packages/coding-agent/docs/extensions.md)               |
| Instruction files off  | [Variables](https://github.com/anomalyco/opencode/blob/990ce89a6a615c017e76714a9612e4e5ae9bcf53/services/site/src/docs/content/instructions.mdx) for project files and `CLAUDE.md` | [`--no-context-files`](https://github.com/earendil-works/pi/blob/f925ebc1f8d8ed718a105937e4647ceff3642ac2/packages/coding-agent/docs/cli.md)                                                     |
| Choice of tools        | Rules per agent                                                                                                                                                                    | [`--tools`](https://github.com/earendil-works/pi/blob/f925ebc1f8d8ed718a105937e4647ceff3642ac2/packages/coding-agent/docs/cli.md); the default four include no web tool                          |
| Sub-agents             | [Built in](https://github.com/anomalyco/opencode/blob/990ce89a6a615c017e76714a9612e4e5ae9bcf53/services/site/src/docs/content/agents.mdx)                                          | Only as an example extension                                                                                                                                                                     |

**Judgement.** Pi matches our contract more closely than `agy` on key handling, tools, instruction files and cost data. What speaks for `agy` is that Google builds it for its own models. Whether that gives better code is untested. A relay would work the same way for either, so the choice can stay open until the trials.

## Open points and the trial for each

Trials need a key with a low project cap, in a container like the factory's. Together, trials 1 to 5 are one short session.

| #   | Open point                                                                                               | Trial                                                                                                                                                       |
| --- | -------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 1   | Do all calls go through the relay, including sub-agents and search? Do the answers carry complete usage? | Run with `GOOGLE_GEMINI_BASE_URL` on a logging relay and a dummy key; use one sub-agent and one search. Compare with the `result` usage and with AI Studio. |
| 2   | Which hosts does `agy` contact with a key? Does it start if only the API is reachable?                   | Same run, logging DNS queries and refused connections.                                                                                                      |
| 3   | Do commands see the key?                                                                                 | Without the relay, let the agent run `test -n "$GEMINI_API_KEY" && echo visible`.                                                                           |
| 4   | Does a custom agent or hook really remove web tools on the pinned version?                               | Read `tools` in the `init` event, then ask for a search.                                                                                                    |
| 5   | Do slow commands hang the run?                                                                           | Let the agent run a command of 10 minutes, then finish.                                                                                                     |
| 6   | Do long runs survive?                                                                                    | Build three real tickets with the chosen model. Count errors 400 and early ends.                                                                            |
| 7   | Do our skills work, including the review with sub-agents?                                                | Same three tickets; read the transcripts.                                                                                                                   |
| 8   | Do telemetry events contain prompts in API key mode?                                                     | Hard to see from outside; ask Google, or block the host.                                                                                                    |
| 9   | Exact wording of the Gemini API terms on business use                                                    | The code owner reads [the terms](https://ai.google.dev/gemini-api/terms).                                                                                   |
| 10  | Current state of caps, key types and prices                                                              | Check in AI Studio while creating the key.                                                                                                                  |

## What this means for our adapter contract

**Fits without changes**

- The contract in `scripts/factory/agent-run.ts`: prompt file in; result, transcript and outcome out. The four outcomes are enough, and the time limit is already enforced from outside.
- `scripts/factory/run-prompt.md` names skills as files, allows a review without sub-agents and asks for a commit after every working step. That last rule also limits the damage of a failed long run.
- `FACTORY_MODEL`, `FACTORY_MODEL_KEY` and `FACTORY_SPEND_LIMIT_USD` in `scripts/factory/agents.ts` keep their meaning.

**Must change**

| File                                                                 | Change                                                                                                                                                         |
| -------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `scripts/factory/agents.ts`                                          | New entry for the agent, with the same settings as `claude`                                                                                                    |
| `scripts/factory/agents/<name>/adapter.ts`                           | New. Writes the settings file, starts `agy`, enforces the spend limit and applies the rule from section 4. Maps an exhausted cap or credit to `limit reached`. |
| `scripts/factory/agents/<name>/transcript.ts`                        | New. Removes usage and amounts from `stream-json`                                                                                                              |
| Price table beside the adapter                                       | New. Must refuse a model it does not know, or the limit would not count                                                                                        |
| `scripts/factory/refused-changes.ts`                                 | Add `GEMINI.md`: `agy` obeys it, and today an agent could commit one that steers later runs. Consider `.gemini` too.                                           |
| `scripts/factory/run-prompt.md`                                      | Tell the agent to wait for each command and leave none in the background                                                                                       |
| `.devcontainer/factory/Dockerfile`, `scripts/factory/build-image.ts` | Install the pinned version and check the checksum; new version file beside `claude-code-version`                                                               |
| `.devcontainer/factory/firewall-allowlist.txt`                       | Add `generativelanguage.googleapis.com`                                                                                                                        |
| `.devcontainer/firewall.sh`                                          | Its self-test always probes `api.anthropic.com`. The start would fail if that host were removed from the allowlist.                                            |
| `.devcontainer/factory/verify.sh`                                    | Check the new host and version, and that no `GEMINI_` or `GOOGLE_` variable is set                                                                             |
| `docs/software-factory.md`                                           | Setup of the Google project, cap and key; permitted values of `FACTORY_AGENT`                                                                                  |
| `docs/adr/0003-factory-runs-in-three-stages.md`                      | Note the shared Google addresses, and the relay if it is chosen. The ADR rejected a proxy that filters hosts; this one has another purpose.                    |

**Decide first:** whether one image holds both agents. If so, the allowlist opens both vendors' hosts in every run. An image per agent keeps it narrower but needs a build argument for the allowlist.

## Trial on 2026-12-26

`agy` 1.6.4 (Linux arm64) with `gemini-4-carbon` and a real key, in Podman on a developer's machine. The agent's container had a network without any way out, except to a **relay in a container of its own** that held the real key. This is stricter than the relay on `127.0.0.1` suggested above, and replaces that suggestion. DNS and TLS attempts were logged. Each case ran once.

| Question                           | Result                                                                                                                                                                                                            |
| ---------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Do all calls go through the relay? | Yes, with `GOOGLE_GEMINI_BASE_URL` and a dummy key, also those of sub-agents and web search. All 25 paid answers carried their usage.                                                                             |
| Does `agy` count its sub-agents?   | **No.** It reported 62,312 input tokens (`input_tokens` plus `cache_read_tokens`), the relay counted 105,983. The difference is exactly the sub-agent's four calls. Its own numbers cannot enforce a spend limit. |
| Which other hosts does it contact? | Only `play.googleapis.com` (telemetry). Blocked, it kept trying, but nothing failed.                                                                                                                              |
| Do commands see the key?           | Only the dummy key, because the container has no other.                                                                                                                                                           |
| Can the relay refuse web search?   | Yes. The search is a separate call to `gemini-3.1-flash-lite` with the tool `googleSearch`. After the refusal `agy` went on and ended normally.                                                                   |
| What happens at the spend limit?   | After one answer 403 `PERMISSION_DENIED`, `agy` stopped at once: exit code 3, status `ERROR`, `finished_reason` `error`, and the relay's message in `AGY_ERROR`.                                                  |
| Do slow commands hang the run?     | Not here: it waited for a command of 7 minutes, used its output and ended normally after 437 seconds.                                                                                                             |
| Does it follow skills and commit?  | Yes: it fixed a failing test, committed, and followed a skill in `.agents/skills` that the prompt only named.                                                                                                     |

**Also seen**

- Events have the form `{"event": "result", "result": {…}}`, not a field `type`. The `init` event lists the tools; `search_web`, `generate_image` and browser tools are among them.
- Every call sends at least about 11,400 input tokens, before any of our text. Much of it is cached from the second call on, so the price of cached input matters for the limit.
- `thinking_tokens` are part of `output_tokens` in `agy`'s output, but separate in the API's answers.
- `agy` survived three answers 502 from the relay, caused by a fault of the trial script, and repeated the calls.

**Still open:** long runs with 100 and more tool calls, the x64 build on a hosted runner, and whether telemetry contains prompts. The last one no longer matters if telemetry stays blocked.
