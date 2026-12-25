# Software Factory

The software factory builds a spec ticket without a human present. The code owner applies the label `factory:implement`; a run on GitHub Actions builds the ticket in a firewalled container and opens a PR, which the code owner reviews and merges. The reasons behind the design are in ADRs [0003](adr/0003-factory-runs-in-three-stages.md), [0004](adr/0004-factory-acts-as-one-github-app.md) and [0005](adr/0005-runs-trust-text-by-author.md).

- [Settings](#settings)
- [Setup](#setup)
- [Working with the factory](#working-with-the-factory)
- [Emergency procedure](#emergency-procedure)

This repo is public. Never write keys or amounts of money into tickets, commits or documentation.

## Settings

The names are fixed, because the workflow and scripts use them. Everything except the environment itself can be changed without a PR.

| Name                               | Type                | Meaning                                          | Permitted values                                                                                         |
| ---------------------------------- | ------------------- | ------------------------------------------------ | -------------------------------------------------------------------------------------------------------- |
| `factory`                          | environment         | Holds the secrets below                          | Usable from the branch `main` only                                                                       |
| `FACTORY_APP_PRIVATE_KEY`          | secret in `factory` | Private key of the GitHub App                    | The whole `.pem` file, including its first and last line                                                 |
| `FACTORY_MODEL_KEY`                | secret in `factory` | API key for the agent's model                    | An API key from the factory's own Console workspace                                                      |
| `FACTORY_SPEND_LIMIT_USD`          | secret in `factory` | Spend limit for one run, in US dollars           | Digits, a point and two decimals, the last one not `0`; no currency sign, spaces or thousands separators |
| `FACTORY_APP_CLIENT_ID`            | repository variable | Identifies the GitHub App; not confidential      | The App's client ID (not its numeric App ID)                                                             |
| `FACTORY_AGENT`                    | repository variable | Agent that does the work                         | `claude` or `fake`                                                                                       |
| `FACTORY_MODEL`                    | repository variable | Model the agent uses; the fake agent ignores it  | For `claude`: a full Claude model ID, such as `claude-opus-5-6`                                          |
| `FACTORY_FAKE_SCENARIO`            | repository variable | What the fake agent does; other agents ignore it | `success`, `failed-checks` or `refused-change`                                                           |
| `FACTORY_AGENT_TIME_LIMIT_MINUTES` | repository variable | Time after which the agent is stopped            | Whole number from `1` to `60`                                                                            |

The spend limit is a secret because logs are public and GitHub hides only secrets in them. GitHub hides exact matches of the stored text, which explains its format:

- A short value such as a single digit would be hidden everywhere it occurs and make logs unreadable.
- A tool may print a value ending in `0` without that digit, so it would no longer match and would be visible.

The time limit stops at 60 minutes because the whole job ends after 75, and the checks and the report need the rest.

The monthly spend limit is set only in the Console. GitHub does not know it.

## Setup

You need to be the owner of `ki-zeitalter/k-bot` and an admin of the Claude Console organization that pays for the factory. Do these steps in a browser on the host, in this order. The Agent Dev Container's token cannot do them, and no key should enter that container.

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

### 2. Install the App and create its key

1. On the App's settings page, click **Install App**, then **Install** next to your account.
2. Select **Only select repositories**, choose `ki-zeitalter/k-bot` and nothing else, and click **Install**.
3. Go back to the App's settings page (**Settings** > **Developer settings** > **GitHub Apps** > **Edit**).
4. Open **Credentials** > **Key pairs** and click **New key**. The browser downloads a `.pem` file, which GitHub cannot show again. Do not save it inside the repository folder, because the Agent Dev Container can read everything there.

### 3. Create the environment and the model key

**Environment**

1. In the repo, open **Settings** > **Environments** > **New environment**.
2. Enter the name `factory` and click **Configure environment**.
3. Leave **Required reviewers** and **Wait timer** off, because every run would wait for them.
4. Deselect **Allow administrators to bypass configured protection rules** and click **Save protection rules**.
5. In the **Deployment branches** dropdown, choose **Selected branches and tags**. Click **Add deployment branch or tag rule**, choose the ref type **Branch**, enter `main` and click **Add rule**. `main` must be the only rule. Do not choose **Protected branches only**.
6. Under **Environment secrets**, click **Add environment secret**. Enter the name `FACTORY_APP_PRIVATE_KEY`, paste the whole content of the `.pem` file and click **Add secret**.
7. Delete the `.pem` file. If the key is ever needed again, create a new one.

**Console workspace and model key**

1. In the Claude Console, open [Workspaces](https://platform.claude.com/settings/workspaces) and click **Create workspace**. Name it `k-bot-factory` and click **Create workspace** again. Use it for nothing else.
2. Open [Spend limits](https://platform.claude.com/spending/spend-limits). Under **Workspace limits**, select `k-bot-factory`, click **Set limit** next to **Monthly spend limit** and enter the limit. Do this before creating the key.
3. Open [Service accounts](https://platform.claude.com/keys/service-accounts) and create a service account named `k-bot-factory`. If you are asked for an organization role, choose developer, not admin.
4. In that account's menu, select **Add to workspace** and add it to the workspace `k-bot-factory` with the role Workspace Limited Developer.
5. Open [API keys](https://platform.claude.com/keys/api-keys) and click **Create key**. If the dialog first offers other ways to connect, click **Somewhere else**. Then choose:
   - **Name**: `k-bot-factory`
   - **Expires**: a custom date at most 90 days ahead. It cannot be changed later, so note a reminder to replace the key.
   - **Linked account**: the service account `k-bot-factory`
   - **Scope**: the workspace `k-bot-factory`, not **Organization**
6. The Console shows the key only once. Copy it straight into a new environment secret of `factory` named `FACTORY_MODEL_KEY`.

### 4. Add the Actions settings

1. In the environment `factory`, add the environment secret `FACTORY_SPEND_LIMIT_USD`. Mind the format described under [Settings](#settings).
2. In the repo, open **Settings** > **Secrets and variables** > **Actions** > **Variables**. Create each of these with **New repository variable** and **Add variable**:

   | Name                               | Start value                                                                 |
   | ---------------------------------- | --------------------------------------------------------------------------- |
   | `FACTORY_APP_CLIENT_ID`            | the client ID from step 1                                                   |
   | `FACTORY_AGENT`                    | `fake`; change it to `claude` once the fake agent has passed its trial runs |
   | `FACTORY_MODEL`                    | the ID of the model you want                                                |
   | `FACTORY_FAKE_SCENARIO`            | `success`                                                                   |
   | `FACTORY_AGENT_TIME_LIMIT_MINUTES` | `60`                                                                        |

3. Under **Settings** > **Secrets and variables** > **Actions** > **Secrets**, check that none of the three factory secrets is listed as a repository secret. Workflows on any branch could read it there.

### 5. Create the label

1. In the repo, open **Issues** > **Labels** > **New label**.
2. Enter the name `factory:implement` and the description `Starts a factory run that builds this ticket. Applied by the code owner only.`, then click **Create label**.
3. Create no other `factory:` label, and never name one in an issue template or form: strangers could then apply it.

### 6. Set up the rulesets

Rulesets protect `main` and limit which branches the App can write. Checks can become required only after they have run once. The details are added with [#28](https://github.com/ki-zeitalter/k-bot/issues/28).

### 7. Check the result

- The App's installation page (your **Settings** > **Applications** > **Installed GitHub Apps** > **Configure**) lists only `ki-zeitalter/k-bot` and only the permissions from step 1.
- The environment `factory` has three secrets and `main` as its only deployment branch rule.
- The Console shows the monthly spend limit for the workspace `k-bot-factory`.
- There are five `FACTORY_` repository variables.
- `factory:implement` is the only label starting with `factory:`.

## Working with the factory

### Rules for humans

- **Applying the label is your approval.** It means that you have read the whole spec on GitHub, not in an editor or a chat, and judged it small enough for one run.
- **Read the parent spec too**, if the ticket has one. The run reads it as background.
- **Claude never applies a `factory:` label**, not even when asked to. In the Agent Dev Container it acts with your account, so GitHub cannot tell the two of you apart.
- **The label approves one version.** Later edits do not reach the run. To use them, wait for the run to end and apply the label again.
- **Review the PR as you would a stranger's.** Nothing the factory writes is merged without a human.
- **If the label stays on the ticket** although no run is active, publish never ran. Remove the label by hand before you apply it again.

### The size rule

A ticket is small enough if all three are true:

1. It describes **one behaviour that can be verified by itself**.
2. Its PR can be **reviewed in one sitting**.
3. The work **fits one context window** of the agent.

If in doubt, split the ticket and label the parts one after the other. A run refuses a ticket that has sub-issues.

## Emergency procedure

Use it if a key may have leaked, the factory posts or pushes something it should not, or runs start that you did not start. Keep to this order: stop first, clean up last. Assume that anything that was public for a moment has been copied; deleting it does not make a key safe again.

1. **Disable the workflow.** In the repo, open **Actions**, click the factory's workflow in the left sidebar, open the **...** menu and click **Disable workflow**. This does not stop runs that have already started: open each queued or running one and click **Cancel workflow**.
2. **Revoke the model key.** In the Console, open [API keys](https://platform.claude.com/keys/api-keys) and delete the key `k-bot-factory`. **Disable** also stops it, but can be undone.
3. **Suspend the App.** Click your profile picture, then **Settings** > **Applications** > **Installed GitHub Apps** > **Configure** next to the App > **Suspend**.
4. **Delete what was published**: the comment, or the PR's branch after closing the PR. If the text is in a log or an attached file, delete the Actions run: **...** menu next to the run > **Delete workflow run**. Save what you need for the investigation first, outside the repo.

To start again after finding the cause:

1. If the App key may have leaked, create a new one, replace the secret `FACTORY_APP_PRIVATE_KEY`, and delete the old key under **Credentials** > **Key pairs**.
2. Create a new model key as in [step 3](#3-create-the-environment-and-the-model-key) and replace the secret `FACTORY_MODEL_KEY`.
3. Unsuspend the App on the page where you suspended it.
4. Open the workflow under **Actions** and click **Enable workflow**.
5. Remove `factory:implement` from tickets that still have it.
