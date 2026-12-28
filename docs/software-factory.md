# Software Factory

The software factory builds a spec ticket without a human present. The code owner applies the label `factory:implement`; a run on GitHub Actions builds the ticket in a firewalled container and opens a PR, which the code owner reviews and merges. With the label `factory:implement-mac`, the code owner's Mac builds the ticket instead, with their Google subscription and without an API key; see [Runs on the Mac](#runs-on-the-mac). The reasons behind the design are in ADRs [0003](adr/0003-factory-runs-in-three-stages.md), [0004](adr/0004-factory-acts-as-one-github-app.md), [0005](adr/0005-runs-trust-text-by-author.md), [0006](adr/0006-relay-between-gemini-and-google.md) and [0007](adr/0007-subscription-runs-on-the-code-owners-mac.md).

- [Settings](#settings)
- [Setup](#setup)
- [Working with the factory](#working-with-the-factory)
- [Runs on the Mac](#runs-on-the-mac)
- [Emergency procedure](#emergency-procedure)

The factory runs in the workflow **Factory implement** (`.github/workflows/factory-implement.yml`).

This repo is public. Never write keys or amounts of money into tickets, commits or documentation.

## Settings

The names are fixed, because the workflow and scripts use them. All values are set on GitHub and can be changed there at any time, without a PR.

| Name                               | Type                | Meaning                                          | Permitted values                                                                                                                   |
| ---------------------------------- | ------------------- | ------------------------------------------------ | ---------------------------------------------------------------------------------------------------------------------------------- |
| `factory`                          | environment         | Holds the secrets below                          | Usable from the branch `main` only                                                                                                 |
| `FACTORY_APP_PRIVATE_KEY`          | secret in `factory` | Private key of the GitHub App                    | The whole `.pem` file, including its first and last line                                                                           |
| `FACTORY_MODEL_KEY`                | secret in `factory` | API key for the agent's model                    | A key used only by the factory, from the vendor of the agent in `FACTORY_AGENT`: Google or Anthropic                               |
| `FACTORY_SPEND_LIMIT_USD`          | secret in `factory` | Spend limit for one run, in US dollars           | Digits, a point and two decimals, the last one not `0`; no currency sign, spaces or thousands separators                           |
| `FACTORY_APP_CLIENT_ID`            | repository variable | Identifies the GitHub App; not confidential      | The App's client ID (not its numeric App ID)                                                                                       |
| `FACTORY_AGENT`                    | repository variable | Agent that does the work                         | `gemini`, `claude` or `fake`                                                                                                       |
| `FACTORY_MODEL`                    | repository variable | Model the agent uses; the fake agent ignores it  | For `gemini`: `gemini-helium`, the standard, or `gemini-4-carbon`. For `claude`: a full Claude model ID, such as `claude-opus-5-6` |
| `FACTORY_FAKE_SCENARIO`            | repository variable | What the fake agent does; other agents ignore it | `success`, `failed-checks`, `refused-change` or `calls-relay`                                                                      |
| `FACTORY_AGENT_TIME_LIMIT_MINUTES` | repository variable | Time after which the agent is stopped            | Whole number from `1` to `60`                                                                                                      |

The spend limit is a secret because logs are public and GitHub hides only secrets in them. GitHub hides exact matches of the stored text, which explains its format:

- A short value such as a single digit would be hidden everywhere it occurs and make logs unreadable.
- A tool may print a value ending in `0` without that digit, so it would no longer match and would be visible.

The spend limit is an estimate and can be exceeded:

- **Gemini**: the relay adds up what each answer used, sub-agents included, with the prices in `scripts/factory/relay/prices.ts`. It compares the sum before each call and lets at most 8 paid calls run at once, so a run can exceed the limit by what 8 calls cost. Each of them can be as large as the model allows, so with a small limit the excess can be larger than the limit itself. A model without a price there is refused as a setting. When Google changes a price, change that file.
- **Claude**: Claude Code compares its own estimate after each answer of the model. Reviews by sub-agents count, too.

The agent can get less time than `FACTORY_AGENT_TIME_LIMIT_MINUTES` says. The agent stage ends 70 minutes after the job began, and the last 19 of them are reserved for saving the commits and running the checks. The agent gets what is left after building the image and installing the dependencies, so a value close to `60` is probably never fully used. The ticket says so if this stopped the agent.

To change the agent, the model or a limit, change its value on GitHub. It applies to runs that start afterwards. If you change between Gemini and Claude, change `FACTORY_AGENT`, `FACTORY_MODEL` and `FACTORY_MODEL_KEY` together.

The monthly spend limit is set only at Google or in the Claude Console. GitHub does not know it. In the Console it is certain. Google's cap and prepaid credit react about 10 minutes late, so they limit the damage and are not exact.

A run checks these settings first. If one is missing or invalid, it stops, names the setting in its log and leaves the label on the ticket.

## Setup

You need to be the owner of `ki-zeitalter/k-bot` and have the Google account that pays for the factory (or, for Claude, be an admin of the Claude Console organization). Do these steps in a browser on the host, in this order. The Agent Dev Container's token cannot do them, and no key should enter that container.

Finish steps 1 to 4 before the workflow is on `main`. GitHub creates an environment that a workflow names but that does not exist, and creates it without protection.

### 1. Create the GitHub App

1. Click your profile picture, then **Settings** > **Developer settings** > **GitHub Apps** > **New GitHub App**.
2. Fill in:
   - **GitHub App name**: `k-bot-factory`. Names are unique across GitHub; if it is taken, choose another of at most 34 characters.
   - **Homepage URL**: `https://github.com/ki-zeitalter/k-bot`
   - **Callback URL** and **Setup URL**: leave empty.
   - **Request user authorization (OAuth) during installation** and **Enable Device Flow**: not selected.
   - **Webhook** > **Active**: not selected.
3. Under **Permissions**, set these repository permissions:

   | Permission    | Access                         |
   | ------------- | ------------------------------ |
   | Contents      | Read & write                   |
   | Issues        | Read & write                   |
   | Pull requests | Read & write                   |
   | Metadata      | Read-only (GitHub requires it) |

   Leave everything else at **No access**, including Workflows, Administration, Secrets and Commit statuses, and all account permissions.

4. Under **Where can this GitHub App be installed?**, select **Only on this account**. This makes the App private.
5. Click **Create GitHub App**.
6. On the App's settings page, note the **Client ID** for step 4.

### 2. Create the App's key and install the App

Create the key first: GitHub may refuse to install an App that has none.

1. On the App's settings page (**Settings** > **Developer settings** > **GitHub Apps** > **Edit**), create a private key. Depending on which version of the page GitHub shows you:
   - open **Credentials** > **Key pairs** and click **New key**, or
   - scroll to **Private keys** and click **Generate a private key**.
2. The browser downloads a `.pem` file, which GitHub cannot show again. Do not save it inside the repository folder, because the Agent Dev Container can read everything there.
3. On the same settings page, click **Install App**, then **Install** next to your account.
4. Select **Only select repositories**, choose `ki-zeitalter/k-bot` and nothing else, and click **Install**.

### 3. Create the environment and the model key

**Environment**

1. In the repo, open **Settings** > **Environments** > **New environment**.
2. Enter the name `factory` and click **Configure environment**.
3. Leave **Required reviewers** and **Wait timer** off, because every run would wait for them.
4. Deselect **Allow administrators to bypass configured protection rules** and click **Save protection rules**.
5. In the **Deployment branches** dropdown, choose **Selected branches and tags**. Click **Add deployment branch or tag rule**, choose the ref type **Branch**, enter `main` and click **Add rule**. `main` must be the only rule. Do not choose **Protected branches only**.
6. Under **Environment secrets**, click **Add environment secret**. Enter the name `FACTORY_APP_PRIVATE_KEY`, paste the whole content of the `.pem` file and click **Add secret**.
7. Delete the `.pem` file. If the key is ever needed again, create a new one.

**Google project and model key, for Gemini**

The code owner followed these steps on 2026-12-27. If a page looks different by now, follow the page.

1. Read the [terms of the Gemini API](https://ai.google.dev/gemini-api/terms). They speak of professional or business use, and only you can judge that for a private account.
2. In [Google AI Studio](https://aistudio.google.com), create a project named `k-bot-factory`, or create it in the Google Cloud console and import it under **Dashboard** > **Projects** > **Import projects**. Use it for nothing else.
3. Open [Billing](https://aistudio.google.com/billing) and set up billing for the project with prepaid credit (**Prepay**). Buy a small amount with **Buy credits** and do not set up automatic reload. If it is on, turn it off under **Manage auto-reload**. The credit belongs to the billing account: when it is used up, the keys of all its projects stop working.
4. Open [Spend](https://aistudio.google.com/spend), select the project and set the monthly limit under **Monthly spend cap** > **Edit spend cap**. Do this before creating the key. Google calls the cap experimental.
5. Open [API keys](https://aistudio.google.com/api-keys), click **Create API key** and choose the project `k-bot-factory`. New keys are "auth keys", which reach only the Gemini API. Do not use an older standard key.
6. Copy the key straight into a new environment secret of `factory` named `FACTORY_MODEL_KEY`.

**`gemini-helium` with a key.** With an API key, `agy` offers a fixed list of models, and Helium was [reported missing](https://github.com/google-antigravity/antigravity-cli/issues/2708) from it. The factory therefore describes the model in the settings of `agy`. This works with the pinned version 1.6.4. If a run ends as `error` after an update of `agy` and the transcript says that the model is not known, set `FACTORY_MODEL` to `gemini-4-carbon`, which costs more.

**Console workspace and model key, for Claude**

Only needed if `FACTORY_AGENT` is to be `claude`.

1. In the Claude Console, open [Workspaces](https://platform.claude.com/settings/workspaces) and click **Create workspace**. Name it `k-bot-factory` and click **Create workspace** again. Use it for nothing else.
2. Open [Spend limits](https://platform.claude.com/spending/spend-limits). Under **Workspace limits**, select `k-bot-factory`, click **Set limit** next to **Monthly spend limit** and enter the limit. Do this before creating the key.
3. Open [Service accounts](https://platform.claude.com/keys/service-accounts) and create a service account named `k-bot-factory`. If you are asked for an organization role, choose developer, not admin.
4. In that account's menu, select **Add to workspace** and add it to the workspace `k-bot-factory` with the role Workspace Limited Developer.
5. Open [API keys](https://platform.claude.com/keys/api-keys) and click **Create key**. If the dialog first offers other ways to connect, click **Somewhere else**. Then choose:
   - **Name**: `k-bot-factory`
   - **Expires**: a custom date at most 90 days ahead. It cannot be changed later, so note a reminder to replace the key.
   - **Linked account**: the service account `k-bot-factory`
   - **Scope**: the workspace `k-bot-factory`, not **Organization**
6. The Console shows the key only once. Copy it straight into the environment secret `FACTORY_MODEL_KEY` of `factory`.

While there is no model key yet, store a random text as `FACTORY_MODEL_KEY` instead, for example from `openssl rand -hex 24`. It is enough for runs with the fake agent, also for the scenario `calls-relay`: Google then refuses its two model calls, and the transcript shows the status of its answers. With a real Gemini key, they would cost a little.

### 4. Add the Actions settings

1. In the environment `factory`, add the environment secret `FACTORY_SPEND_LIMIT_USD`. Mind the format described under [Settings](#settings).
2. In the repo, open **Settings** > **Secrets and variables** > **Actions** > **Variables**. Create each of these with **New repository variable** and **Add variable**:

   | Name                               | Start value                                                                 |
   | ---------------------------------- | --------------------------------------------------------------------------- |
   | `FACTORY_APP_CLIENT_ID`            | the client ID from step 1                                                   |
   | `FACTORY_AGENT`                    | `fake`; change it to `gemini` once the fake agent has passed its trial runs |
   | `FACTORY_MODEL`                    | `gemini-helium`                                                             |
   | `FACTORY_FAKE_SCENARIO`            | `success`                                                                   |
   | `FACTORY_AGENT_TIME_LIMIT_MINUTES` | `60`                                                                        |

3. Under **Settings** > **Secrets and variables** > **Actions** > **Secrets**, check that none of the three factory secrets is listed as a repository secret. Workflows on any branch could read it there.

### 5. Create the label

1. In the repo, open **Issues** > **Labels** > **New label**.
2. Enter the name `factory:implement` and the description `Starts a factory run that builds this ticket. Applied by the code owner only.`, then click **Create label**.
3. For [runs on the Mac](#runs-on-the-mac), also create the label `factory:implement-mac` with the description `Builds this ticket on the code owner's Mac. Applied by the code owner only.`.
4. Create no other `factory:` label, and never name one in an issue template or form: strangers could then apply it.

### 6. Set up the rulesets

Rulesets protect `main` and limit which branches the App can write. The reasons are in [ADR 0004](adr/0004-factory-acts-as-one-github-app.md).

**Before you start**

- `.github/CODEOWNERS` and `.github/workflows/checks.yml` must be on `main`. GitHub reads the code owners from the PR's base branch.
- The three checks named below must have run on at least one PR. If a required check never runs, no PR can be merged.

**Create the rulesets**

Create four rulesets under **Settings** > **Rules** (on some pages called **Rulesets**) > **Rulesets** > **New ruleset**: three with **New branch ruleset**, the last with **New tag ruleset**. For each one:

1. Enter the name and set **Enforcement status** to **Active**.
2. Under **Bypass list**, add what the table says. **Add bypass** finds your account by its login. Never add the App or a role.
3. Under **Target branches** or **Target tags**, add the targets with **Add target**.
4. Select exactly the rules listed. **Restrict deletions** and **Block force pushes** may be selected already; deselect them where they are not listed. Leave settings that are not mentioned as they are.
5. Click **Create**.

| Name             | Bypass list                                           | Targets                                                                          | Rules                                                                                                                         |
| ---------------- | ----------------------------------------------------- | -------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------- |
| `main: checks`   | empty                                                 | Include by pattern `main`                                                        | Restrict deletions; Block force pushes; Require a pull request before merging; Require status checks to pass (settings below) |
| `main: approval` | `ki-zeitalter`, changed to **For pull requests only** | Include by pattern `main`                                                        | Require a pull request before merging (settings below)                                                                        |
| `other branches` | `ki-zeitalter`, **Always allow**                      | Include all branches; exclude by pattern `main`; exclude by pattern `factory/**` | Restrict creations; Restrict updates; Restrict deletions                                                                      |
| `tags`           | `ki-zeitalter`, **Always allow**                      | Include all tags                                                                 | Restrict creations; Restrict updates; Restrict deletions                                                                      |

To change a bypass to **For pull requests only**, open the **...** menu next to **Always allow**.

Settings in `main: checks`:

- **Require a pull request before merging**: **Required approvals** is `0`, and none of the review options is selected. Approval belongs in the other ruleset, because this one has no bypass.
- **Require status checks to pass**: add these three checks. Type each name exactly and click **+**. If GitHub offers a source for the check, choose **GitHub Actions**.
  - `check:all`
  - `Repowise health and security`
  - `Dependency review`
- **Require branches to be up to date before merging**: not selected.

Settings in `main: approval`, under **Require a pull request before merging**:

- **Required approvals**: `1`
- **Dismiss stale pull request approvals when new commits are pushed**: selected
- **Require review from Code Owners**: selected
- **Require approval of the most recent reviewable push**: selected. Without it, the App could add commits to a PR you opened, approve them and merge.

`factory/**` covers `factory/24`, but not nested names such as `factory/24/fix`.

**Confirm that they work**

Run the commands on the host, in a clone of the repo and with `gh` logged in as the code owner. GitHub shows the bypass lists only to accounts that can edit rulesets.

1. **The rulesets are as described.** Compare the output with the table and settings above. All four must have `"enforcement": "active"`, and `main: checks` must have an empty `bypass_actors`:

   ```bash
   for id in $(gh api repos/ki-zeitalter/k-bot/rulesets --jq '.[].id'); do
     gh api "repos/ki-zeitalter/k-bot/rulesets/$id" --jq '{name, target, enforcement, bypass_actors, conditions, rules}'
   done
   ```

2. **The code owners file is valid.** This prints `{"errors":[]}`:

   ```bash
   gh api repos/ki-zeitalter/k-bot/codeowners/errors
   ```

3. **A direct push to `main` is refused.** This pushes an empty commit without touching your checkout. The push must fail with `GH013: Repository rule violations found`. If it succeeds, `main` has an extra empty commit and the ruleset is wrong:

   ```bash
   git fetch origin
   git push origin "$(git commit-tree -p origin/main -m 'Test the rulesets' 'origin/main^{tree}'):refs/heads/main"
   ```

4. **You cannot merge while a check fails.** Open a PR from a new branch with a badly formatted `.ts` file, so that `check:all` fails. When the checks have finished, the PR must not offer you any way to merge, not even with the bypass.
5. **You can merge your own PR with the bypass.** Fix the formatting in the same PR. Once all checks pass, the PR still lacks an approval, but offers to merge by bypassing the rules. Merge it: only the merge itself proves that the bypass works. Choose a harmless change for this PR.

That the App can write only `factory/**` cannot be tried by hand, because it needs the App's token. It was tested with the same rules in [#20](https://github.com/ki-zeitalter/k-bot/issues/20).

**Later changes**

- If you rename a check in the workflow, rename it in `main: checks` too. Otherwise every PR waits for a check that never runs.
- If a required check itself is broken and even the PR that fixes it cannot pass, remove the check from `main: checks`, merge the fix and add the check again.
- If you push a fix to the App's PR, your own approval no longer counts. Merge with the bypass.

### 7. Check the result

- The App's installation page (your **Settings** > **Applications** > **Installed GitHub Apps** > **Configure**) lists only `ki-zeitalter/k-bot` and only the permissions from step 1.
- The environment `factory` has three secrets and `main` as its only deployment branch rule.
- For Gemini: AI Studio shows the monthly spend cap for the project `k-bot-factory`, and automatic reload is off. For Claude: the Console shows the monthly spend limit for the workspace `k-bot-factory`.
- There are five `FACTORY_` repository variables.
- `factory:implement` and `factory:implement-mac` are the only labels starting with `factory:`.
- Four rulesets are active, and the confirmations in [step 6](#6-set-up-the-rulesets) succeeded.

## Working with the factory

### Rules for humans

- **Applying the label is your approval.** It means that you have read the whole spec on GitHub, not in an editor or a chat, and judged it small enough for one run.
- **Read the parent spec too**, if the ticket has one. The run reads it as background.
- **Claude never applies a `factory:` label**, not even when asked to. In the Agent Dev Container it acts with your account, so GitHub cannot tell the two of you apart.
- **The label approves one version.** Later edits do not reach the run. To use them, wait for the run to end and apply the label again.
- **Review the PR as you would a stranger's.** Nothing the factory writes is merged without a human.
- **If the comment says only that the run was blocked**, the model key was in the agent's commits or report. Nothing was pushed or attached. The agent had no reason to copy the key, so replace it and look at the ticket's text before you start another run.
- **If the label stays on the ticket** although no run is active, publish never ran. Remove the label by hand before you apply it again.

### What happens in a run

1. **Trust check**: decides whether the run starts at all. A second run for the same ticket then waits until the first has ended; runs for different tickets work in parallel. Only one run per ticket can wait: a third replaces it.
2. **Prepare**: reads the ticket, or refuses it.
3. **Agent**: builds the factory image from `main` and checks it, installs the dependencies, lets the agent work and runs the checks. All of this except the build happens in containers. They reach the npm registry, and nothing else, with these exceptions:

   - **An agent with access of its own**, such as Claude: its container also reaches the hosts that `scripts/factory/agents.ts` lists for it.
   - **An agent that uses the relay**, such as Gemini and the fake agent: while it works, the relay runs in a second container, which reaches only the Gemini API and alone has the model key and the spend limit. The agent's container also reaches the relay. If the relay does not start, breaks or cannot tell what an answer cost, the run ends as `error`.

   The agent follows `scripts/factory/run-prompt.md`, which names the skills it has to read and wins over them. Gemini never gets the model key: its container has only a dummy, and `agy` cannot search the web, because the relay refuses that. Claude Code gets the model key, but the commands it runs do not get it in their environment; a command that searches for it can still find it. It loads neither the settings in `.claude/` nor any `CLAUDE.md`, because they are for work in the Agent Dev Container, and it has no web search, which would bypass the firewall.

4. **Publish**: starts after the last container has stopped, and only then gets the App's token. It opens the PR or reports to the ticket.

A run ends after 75 minutes at the latest. The agent stage is stopped after 70, so that publish can still report.

The factory image adds to the Agent Dev Container's image what is in `.devcontainer/factory/`: a firewall that allows only the hosts each container is started with, Chromium, Google's agent CLI `agy`, and settings that let Claude Code run without permission checks. The version of `agy` is in `agy-version` there, with the SHA-256 of its downloads in `agy-checksums`; if a download does not match, the build fails, whatever the agent. `install-agy.sh` says how to change both. The version of Claude Code is in `claude-code-version`; those of Repowise and Playwright are the project's own.

If you cancel a run, nothing is published and the label stays.

### Whose text the agent reads

The accounts in `scripts/factory/trusted-authors.json` on `main` are the trusted authors. Only they can start or re-run a run; for anyone else, the run ends with a note in its log and leaves the label on the ticket.

The agent gets only text that a trusted author wrote and last edited:

- **The ticket**, as it was when it was labelled. If somebody else wrote it, or last changed its title or body, the run refuses it.
- **Comments** from before the label. All others are left out, including those edited after the label.
- **The parent's title and body.** If it was edited after the label or by somebody else, the run refuses the ticket.

The agent sees only what you see when you read the ticket on GitHub:

- **Removed**: HTML comments, even from code blocks; invisible characters; link definitions that nothing uses; the alternative text of images.
- **Refused, with the line**: text that GitHub may hide, such as other HTML with attributes, unknown tags, footnotes, link titles and diagrams, and code blocks whose end is not clear. Tags like `<string>` belong in backticks.
- **Not checked**: the addresses of links, which you see only when you point at them.

A refused run explains the reason on the ticket and removes the label. If you edited the ticket while applying the label, apply it again.

### Tickets that are not ready

A run also refuses a ticket, before the agent starts, if it

- **has open blockers**: wait until they are closed, or remove the relationship
- **has sub-issues**, open or closed: label those instead
- **already has an open PR from the factory**: merge or close it first. PRs from forks do not count.
- **also has the label of the other kind of run**: use only one of `factory:implement` and `factory:implement-mac`.

If GitHub does not fully answer these questions, the run fails and the label stays.

### When a run opens no PR

The run explains itself in a comment on the ticket and never tries again by itself. The comment names one of these outcomes:

| Outcome           | Meaning                                                                                                |
| ----------------- | ------------------------------------------------------------------------------------------------------ |
| `gave up`         | The agent could not finish the ticket. The comment says why, what is missing and how to split the work |
| `limit reached`   | The agent reached its time or spend limit, or the quota is used up. The comment says which one         |
| `error`           | The agent or the run broke, the agent left no valid result, or GitHub did not accept the result        |
| `failed checks`   | The agent said that it is done, but `check:all` or a Repowise check failed or took too long            |
| `refused changes` | The agent changed files that only humans may change. See below                                         |

For an agent with a relay, the relay reports the spend limit, and the agent cannot change that report. Everything else about limits and errors comes from inside the agent's container, except for the time limit, and a manipulated agent could fake it. That gains it a wrong reason on the ticket, but never a PR.

If the agent committed anything, the commits are on the branch `factory/<ticket number>`, and you can continue there by hand. Otherwise nothing is pushed, and a branch with that name is from an earlier run. A new run always starts from the current `main` and replaces the branch.

After `refused changes`, nothing is pushed either. The comment lists the files, and the change is attached to the Actions run as `refused-changes.patch`. Read it before you apply it with `git am`, or with `git apply` if it contains no single commits.

### What agents may not change

Changes to these files are refused, even if a later commit reverts them ([ADR 0004](adr/0004-factory-acts-as-one-github-app.md)). If a feature needs one, change it in a PR of your own first.

- **Protected paths**: `.github/`, `.devcontainer/`, `scripts/factory/`, the Repowise gate and the Agent Dev Container's scripts in `scripts/`
- **Instructions for agents**, in any folder: `CLAUDE.md`, `AGENTS.md`, `GEMINI.md`, `.claude/`, `.agents/`, `.agent/`, `.gemini/`, `.mcp.json`
- **Check settings**, in any folder: those of Oxlint, Prettier, TypeScript, Vite, Vitest, Playwright, Repowise and npm. `.gitignore` and `.editorconfig` belong to them, because Oxlint or Prettier obeys them.
- **`package.json`**, in any folder: everything except `dependencies` and `devDependencies`
- **Packages that build or check the project**: everything in `devDependencies` except `@types/*`, and all packages these need, in `package.json` and `package-lock.json`. Update them in a PR of your own.
- **Packages from elsewhere**: a new or updated package must come from the npm registry under its own name. Files, folders, git, URLs and aliases (`npm:`) are refused, and so is a package that installs a command the checks use, such as `oxlint` or `node`. An `npm-shrinkwrap.json` is refused, too, because npm prefers it to `package-lock.json`.

Other packages can be added, updated and removed, together with the changes that npm makes to the lockfile for it.

New comments that suppress a finding, skipped or focused tests, and code that Repowise leaves out as generated or copied are not refused, but count as failed checks. The log of the Actions run lists them.

Skipped tests are also counted when `check:all` runs, because code can skip a test without looking like it. Only if there are any, the tests of the starting commit run as well, for comparison; that takes part of the time for the checks.

These rules bind only agents in a run. CI does not enforce them, so your own PRs are not affected. `node scripts/factory/agent-check.ts <starting commit>` checks the commits in the current repo.

### The size rule

A ticket is small enough if all three are true:

1. It describes **one behaviour that can be verified by itself**.
2. Its PR can be **reviewed in one sitting**.
3. The work **fits one context window** of the agent.

If in doubt, split the ticket and label the parts one after the other. A run refuses a ticket that has sub-issues.

## Runs on the Mac

This second way to build a ticket uses the quota of the code owner's Google subscription. It needs no API key and changes nothing about runs by label. Run all commands on the Mac, outside the Agent Dev Container, in a checkout of `main`. You need the Node version from `package.json`, and Podman or Docker.

### Set it up

1. On the settings page of the GitHub App, create a second private key, as in [step 2 of the setup](#2-create-the-apps-key-and-install-the-app). Save the file outside the repository folder. If the terminal may not read it in Downloads (`EPERM`), move it to your home folder with Finder.
2. Store it in the keychain, then delete the file:

   ```bash
   node scripts/factory/github-app.ts <client ID of the App> <file>
   ```

3. Build the image and check that it protects the login. The check attacks a fake login and costs nothing. Go on only if it says `PASSED`:

   ```bash
   node scripts/factory/build-image.ts
   node scripts/factory/check-login.ts
   ```

4. Sign in with the account that has the subscription. The login stays in a volume that only `agy`'s container gets:

   ```bash
   node scripts/factory/google-login.ts sign-in
   ```

Repeat step 3 after each update of `agy` and each change in `.devcontainer/factory/login/`. To sign in again, first end the login with `google-login.ts revoke`.

### Build tickets by label

```bash
node scripts/factory/watch-tickets.ts install
```

Run this once. From then on, also after a restart, the Mac looks for open tickets with the label `factory:implement-mac` every minute while you are logged in, and builds them one after the other.

- **The label is your approval**, as with `factory:implement`. If you edit the ticket after that, the run refuses it: apply the label again.
- **A ticket waits with its label** while the Mac is asleep or switched off, and if a run cannot start, for example because the quota is used up. The Mac then shows a message and tries again every half hour. To stop waiting, remove the label.
- **A run that has started is never repeated by itself.** It removes the label and explains on the ticket why there is no PR, even if it broke off because the Mac was switched off.
- It uses its own copy of `main` in `~/.k-bot-factory/main`, which it keeps up to date. What you have checked out does not matter.
- What it does is in `~/.k-bot-factory/watch.log`, and the log of each run is in `~/.k-bot-factory/logs`.
- `node scripts/factory/watch-tickets.ts uninstall` turns it off and ends a run that is going on. Run `install` again after you have installed another version of Node, or moved Podman.

Google asks for an API key for runs that nobody starts by hand. You start each run with the label, but whether Google sees it that way is not certain; see [ADR 0007](adr/0007-subscription-runs-on-the-code-owners-mac.md).

### Build a ticket by command

```bash
node scripts/factory/build-ticket.ts <ticket number>
```

The command shows the ticket and starts after you confirm. The agent gets exactly the text shown. Use only one way for a ticket: a label or this command.

These apply to both ways:

- Tickets are refused for the same reasons as on GitHub. The command says so only in the terminal, a run by label on the ticket. The command also refuses to start if `scripts/`, `.devcontainer/` or `package-lock.json` differ from `main` on GitHub.
- A run starts only if the account has no AI credits. `agy` does not say whether it would spend them, so this is the only way to be sure that a run costs nothing.
- If the quota is used up during a run, the ticket gets the outcome `limit reached`. `google-login.ts check` shows how much is left.
- The transcript and refused changes stay in `~/.k-bot-factory/runs`. Delete old folders there when you no longer need them.
- Ctrl-C cancels a run that you started with the command. Until the agent and the checks have ended, nothing is published then. Later, look for a branch or a PR that is already there.
- If the run warns that the agent may have read the login, [end the login](#if-the-login-may-have-leaked). No other run starts until then.

### If the login may have leaked

1. End a run that is going on: with Ctrl-C, or with `watch-tickets.ts uninstall` if it was started by label.
2. End the login. This may also sign you out of `agy` elsewhere:

   ```bash
   node scripts/factory/google-login.ts revoke
   ```

3. If the command says that the login was **not** revoked, it may still be valid: try again until it works. Google does not list this login among the connected apps. Also change the password of the Google account and check its recent activity, but do not rely on that alone, because it may not end the login.

If the App's key may have leaked, delete it on the settings page of the App.

## Emergency procedure

Use it if a key may have leaked, the factory posts or pushes something it should not, or runs start that you did not start. Keep to this order: stop first, clean up last. Assume that anything that was public for a moment has been copied; deleting it does not make a key safe again.

1. **Disable the workflow.** In the repo, open **Actions**, click **Factory implement** in the left sidebar, open the **...** menu and click **Disable workflow**. This does not stop runs that have already started: open each queued or running one and click **Cancel workflow**. On the Mac, run `node scripts/factory/watch-tickets.ts uninstall`.
2. **Revoke the model key.** For Gemini, open [API keys](https://aistudio.google.com/api-keys) in AI Studio and delete the factory's key; it can take a few minutes until it stops working. For Claude, open [API keys](https://platform.claude.com/keys/api-keys) in the Console and delete the key `k-bot-factory`. **Disable** also stops it, but can be undone.
3. **Suspend the App.** Click your profile picture, then **Settings** > **Applications** > **Installed GitHub Apps** > **Configure** next to the App > **Suspend**.
4. **Delete what was published**: the comment, or the PR's branch after closing the PR. If the text is in a log or an attached file, delete the Actions run: **...** menu next to the run > **Delete workflow run**. Save what you need for the investigation first, outside the repo.

To start again after finding the cause:

1. If the App key may have leaked, create a new one, replace the secret `FACTORY_APP_PRIVATE_KEY`, and delete the old key on the page where you created it ([step 2](#2-create-the-apps-key-and-install-the-app)).
2. Create a new model key as in [step 3](#3-create-the-environment-and-the-model-key) and replace the secret `FACTORY_MODEL_KEY`.
3. Unsuspend the App on the page where you suspended it.
4. Open **Factory implement** under **Actions** and click **Enable workflow**.
5. Remove `factory:implement` and `factory:implement-mac` from tickets that still have them. On the Mac, run `watch-tickets.ts install` again.
