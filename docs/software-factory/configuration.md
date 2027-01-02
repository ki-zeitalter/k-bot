# Configuring the software factory

Where each setting is, what it means and how to change it. [Setup](setup.md) says how to create them the first time.

This repo is public. Never write keys or amounts of money into tickets, commits or documentation.

- [Runs on GitHub](#runs-on-github)
- [Runs on the Mac](#runs-on-the-mac)
- [Both](#both)

## Runs on GitHub

The names are fixed, because the workflow and scripts use them. All values are set on GitHub and can be changed there at any time, without a PR: secrets under **Settings** > **Environments** > **factory**, variables under **Settings** > **Secrets and variables** > **Actions** > **Variables**.

| Name                               | Type                | Meaning                                                                                            | Permitted values                                                                                                                   |
| ---------------------------------- | ------------------- | -------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------- |
| `factory`                          | environment         | Holds the secrets below                                                                            | Usable from the branch `main` only                                                                                                 |
| `FACTORY_APP_PRIVATE_KEY`          | secret in `factory` | Private key of the GitHub App                                                                      | The whole `.pem` file, including its first and last line                                                                           |
| `FACTORY_MODEL_KEY`                | secret in `factory` | API key for the agent's model                                                                      | A key used only by the factory, from the vendor of the agent in `FACTORY_AGENT`: Google or Anthropic                               |
| `FACTORY_SPEND_LIMIT_USD`          | secret in `factory` | Spend limit for one run, in US dollars                                                             | Digits, a point and two decimals, the last one not `0`; no currency sign, spaces or thousands separators                           |
| `FACTORY_FAL_KEY`                  | secret in `factory` | The fal.ai key of the runs on GitHub. Only runs that generate assets need it                       | A key used only by these runs, with only the `API` permissions                                                                     |
| `FACTORY_ASSET_LIMIT_USD`          | secret in `factory` | [Asset limit](#the-asset-limit) for one run, in US dollars. Only runs that generate assets need it | As `FACTORY_SPEND_LIMIT_USD`                                                                                                       |
| `FACTORY_APP_CLIENT_ID`            | repository variable | Identifies the GitHub App; not confidential                                                        | The App's client ID (not its numeric App ID)                                                                                       |
| `FACTORY_AGENT`                    | repository variable | Agent that does the work                                                                           | `gemini`, `claude` or `fake`                                                                                                       |
| `FACTORY_MODEL`                    | repository variable | Model the agent uses; the fake agent ignores it                                                    | For `gemini`: `gemini-helium`, the standard, or `gemini-4-carbon`. For `claude`: a full Claude model ID, such as `claude-opus-5-6` |
| `FACTORY_FAKE_SCENARIO`            | repository variable | What the fake agent does; other agents ignore it                                                   | `success`, `failed-checks`, `refused-change` or `calls-relay`                                                                      |
| `FACTORY_AGENT_TIME_LIMIT_MINUTES` | repository variable | Time after which the agent is stopped                                                              | Whole number from `1` to `60`                                                                                                      |

A run checks these settings first. If one is missing or invalid, it stops, names the setting in its log and leaves the label on the ticket. The two for assets are different: without them, only a ticket with [a line `Assets:`](../software-factory.md#tickets-that-need-assets) is refused, with a comment. If the asset limit has the wrong format, such a run ends as `error`.

### Changing the agent or the model

To change the agent, the model or a limit, change its value on GitHub. It applies to runs that start afterwards. If you change between Gemini and Claude, change `FACTORY_AGENT`, `FACTORY_MODEL` and `FACTORY_MODEL_KEY` together.

### The spend limit

The spend limit is a secret because logs are public and GitHub hides only secrets in them. GitHub hides exact matches of the stored text, which explains its format:

- A short value such as a single digit would be hidden everywhere it occurs and make logs unreadable.
- A tool may print a value ending in `0` without that digit, so it would no longer match and would be visible.

The spend limit is an estimate and can be exceeded:

- **Gemini**: the relay adds up what each answer used, sub-agents included, with the prices in `scripts/factory/relay/prices.ts`. It compares the sum before each call and lets at most 8 paid calls run at once, so a run can exceed the limit by what 8 calls cost. Each of them can be as large as the model allows, so with a small limit the excess can be larger than the limit itself. A model without a price there is refused as a setting. When Google changes a price, change that file.
- **Claude**: Claude Code compares its own estimate after each answer of the model. Reviews by sub-agents count, too.

The monthly spend limit is set only at Google or in the Claude Console. GitHub does not know it. In the Console it is certain. Google's cap and prepaid credit react about 10 minutes late, so they limit the damage and are not exact.

### The time limit

The agent can get less time than `FACTORY_AGENT_TIME_LIMIT_MINUTES` says. The agent stage ends 70 minutes after the job began, and the last 19 of them are reserved for saving the commits and running the checks. The agent gets what is left after building the image and installing the dependencies, so a value close to `60` is probably never fully used. The ticket says so if this stopped the agent.

## Runs on the Mac

None of the settings above apply here. There is little to choose, so that a run cannot cost money by mistake. Only a ticket with [a line `Assets:`](../software-factory.md#tickets-that-need-assets) lets its run spend money:

| What                        | Value                                                                                                                      | Where to change it                                                                                            |
| --------------------------- | -------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------- |
| Agent and model             | `agy` with `gemini-4-neon-high`                                                                                            | `LOGIN_MODEL` in `scripts/factory/login/agy.ts`, with a PR                                                    |
| Time limit of the agent     | 60 minutes                                                                                                                 | `AGENT_LIMIT_MINUTES` in `scripts/factory/time-limits.ts`, with a PR                                          |
| Limit of the costs          | The quota of the subscription. A run starts only if the account has no AI credits                                          | Nowhere: `agy` does not say whether it would spend credits                                                    |
| How often it looks for work | Every minute; every half hour after a run that could not start                                                             | `scripts/factory/watch-tickets.ts`, with a PR                                                                 |
| Address of the dashboard    | <http://localhost:4747>, only on this Mac                                                                                  | `scripts/factory/dashboard/address.ts`, with a PR                                                             |
| Container program           | Podman if it is installed, otherwise Docker                                                                                | The variable `FACTORY_ENGINE`, only for commands you start yourself                                           |
| Key of the GitHub App       | In the macOS keychain, as `k-bot-factory-app`                                                                              | `github-app.ts`, see [setup](setup.md#8-set-up-the-mac)                                                       |
| fal.ai key and asset limit  | In the macOS keychain, as `k-bot-factory-fal`. Only runs that generate assets need them                                    | `fal-key.ts store` or `delete`, see [below](#the-asset-limit)                                                 |
| Telegram bot and chat       | In the macOS keychain, as `k-bot-factory-telegram`. Only for [messages on your phone](operation.md#messages-on-your-phone) | `telegram.ts store` or `delete`, see [setup](setup.md#11-get-messages-on-your-phone)                          |
| Long problem, messages      | 30 minutes until a problem of the service is a message on your phone. 5 tries to send a message, a minute apart            | `LONG_PROBLEM_POLLS` in `scripts/factory/reports.ts` and `MAX_TRIES` in `scripts/factory/phone.ts`, with a PR |
| Google login                | In the volume `k-bot-factory-login`, which only `agy`'s container gets                                                     | `google-login.ts sign-in`, `check` or `revoke`                                                                |

To sign in with another account, end the login first with `google-login.ts revoke`.

## Both

### The asset limit

A run whose ticket has a line `Assets:` can spend up to this limit on fal.ai, in addition to what the model costs. The Mac and GitHub each have a limit and a key of their own:

- **On the Mac**, `node scripts/factory/fal-key.ts store` asks for the limit and the key, and replaces both.
- **On GitHub**, they are the secrets `FACTORY_ASSET_LIMIT_USD` and `FACTORY_FAL_KEY`.

The limit has the same format as [the spend limit](#the-spend-limit): two decimals, the last one not `0`.

Before each request, the asset relay reserves the maximum price that [the model list](../assets.md#the-model-list) has for the model, and refuses the request if that would exceed the limit. A run can therefore reach the limit before it has really spent that much, but does not exceed it. After the first refusal, it generates nothing more, and [the run ends as `limit reached`](../software-factory.md#when-a-run-opens-no-pr) once the agent has finished the rest.

The limit counts for one run. For all runs together, the prepaid balance at fal.ai without automatic top-up is the limit.

### Files in this repo

Agents may not change them, so each change needs a PR of your own.

| What                                            | File                                                                                        |
| ----------------------------------------------- | ------------------------------------------------------------------------------------------- |
| Whose tickets and labels count                  | `scripts/factory/trusted-authors.json`                                                      |
| What the agent is told to do                    | `scripts/factory/run-prompt.md`, and `architecture-scan/prompt.md` for an Architecture Scan |
| Which files agents may not change               | `scripts/factory/refused-changes.ts`, and `package-rules.ts` for packages                   |
| Which hosts an agent on GitHub may reach        | `scripts/factory/agents.ts`                                                                 |
| Which hosts `agy` may reach with a Google login | `scripts/factory/login/hosts.ts`                                                            |
| Prices for the spend limit                      | `scripts/factory/relay/prices.ts`                                                           |
| Models for assets, and their maximum prices     | `scripts/assets/generators.json`                                                            |
| Which hosts the asset relay may reach           | `scripts/factory/asset-relay/start.ts`                                                      |

After a new version of `agy` or a change in `.devcontainer/factory/login/`, check on the Mac that the login is still protected. Go on only if it says `PASSED`:

```bash
node scripts/factory/build-image.ts
node scripts/factory/check-login.ts
```

The factory image adds to the Agent Dev Container's image what is in `.devcontainer/factory/`: a firewall that allows only the hosts each container is started with, Chromium, Google's agent CLI `agy`, and settings that let Claude Code run without permission checks. The version of `agy` is in `agy-version` there, with the SHA-256 of its downloads in `agy-checksums`; if a download does not match, the build fails, whatever the agent. `install-agy.sh` says how to change both. The version of Claude Code is in `claude-code-version`; those of Repowise and Playwright are the project's own.
