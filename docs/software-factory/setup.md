# Setting up the software factory

This is done once. [Software Factory](../software-factory.md) explains what you are setting up, and [Configuration](configuration.md) lists all settings.

You need to be the owner of `ki-zeitalter/k-bot`. Do steps 1 to 7 on the host, in this order, mostly in a browser, and step 10 if you need it. The Agent Dev Container's token cannot do them, and no key should enter that container.

| Steps  | For runs on GitHub                | For runs on the Mac               | What you need                                                                                                                               |
| ------ | --------------------------------- | --------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------- |
| 1 to 2 | yes                               | yes                               |                                                                                                                                             |
| 3 to 4 | yes                               | no                                | The Google account that pays for the API, or, for Claude, the admin role in the Claude Console organization                                 |
| 5 to 7 | yes                               | yes                               |                                                                                                                                             |
| 8      | no                                | yes                               | A Mac with Podman or Docker and the Node version from `package.json`, and a personal Google account with a subscription that includes `agy` |
| 9      | no                                | only for tickets that need assets | An account at fal.ai with a prepaid balance                                                                                                 |
| 10     | only for tickets that need assets | no                                | The same                                                                                                                                    |
| 11     | no                                | only for messages on your phone   | The Telegram app                                                                                                                            |

Finish steps 1 to 4 before the workflow is on `main`. GitHub creates an environment that a workflow names but that does not exist, and creates it without protection.

## 1. Create the GitHub App

1. Click your profile picture, then **Settings** > **Developer settings** > **GitHub Apps** > **New GitHub App**.
2. Fill in:
   - **GitHub App name**: `k-bot-factory`. Names are unique across GitHub; if it is taken, choose another of at most 34 characters and enter it as `APP_LOGIN` in `scripts/factory/identity.ts`, as it is in the App's URL.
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

## 2. Create the App's key and install the App

Create the key first: GitHub may refuse to install an App that has none.

1. On the App's settings page (**Settings** > **Developer settings** > **GitHub Apps** > **Edit**), create a private key. Depending on which version of the page GitHub shows you:
   - open **Credentials** > **Key pairs** and click **New key**, or
   - scroll to **Private keys** and click **Generate a private key**.
2. The browser downloads a `.pem` file, which GitHub cannot show again. Do not save it inside the repository folder, because the Agent Dev Container can read everything there.
3. On the same settings page, click **Install App**, then **Install** next to your account.
4. Select **Only select repositories**, choose `ki-zeitalter/k-bot` and nothing else, and click **Install**.

## 3. Create the environment and the model key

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

## 4. Add the Actions settings

1. In the environment `factory`, add the environment secret `FACTORY_SPEND_LIMIT_USD`. Mind the format described in [Configuration](configuration.md#the-spend-limit).
2. In the repo, open **Settings** > **Secrets and variables** > **Actions** > **Variables**. Create each of these with **New repository variable** and **Add variable**:

   | Name                               | Start value                                                                 |
   | ---------------------------------- | --------------------------------------------------------------------------- |
   | `FACTORY_APP_CLIENT_ID`            | the client ID from step 1                                                   |
   | `FACTORY_AGENT`                    | `fake`; change it to `gemini` once the fake agent has passed its trial runs |
   | `FACTORY_MODEL`                    | `gemini-helium`                                                             |
   | `FACTORY_FAKE_SCENARIO`            | `success`                                                                   |
   | `FACTORY_AGENT_TIME_LIMIT_MINUTES` | `60`                                                                        |

3. Under **Settings** > **Secrets and variables** > **Actions** > **Secrets**, check that no factory secret is listed as a repository secret. Workflows on any branch could read it there.

## 5. Create the labels

1. In the repo, open **Issues** > **Labels** > **New label**.
2. Enter the name `factory:implement` and the description `Starts a factory run that builds this ticket. Applied by the code owner only.`, then click **Create label**.
3. For runs on the Mac, also create the label `factory:implement-mac` with the description `Builds this ticket on the code owner's Mac. Applied by the code owner only.`.
4. Create the label `interactive-only` with the description `Needs something the factory's agents may not do. The factory refuses it.`.
5. For [Architecture Scans](../software-factory.md#architecture-scans), which run only on the Mac, create two labels:
   - `factory:scan-mac` with the description `Starts an Architecture Scan on the code owner's Mac. Applied by the code owner only.`
   - `architecture-finding` with the description `Found by an Architecture Scan. Applied by the factory only.`
6. Create no other `factory:` label, and never name one in an issue template or form: strangers could then apply it.

## 6. Set up the rulesets

Rulesets protect `main` and limit which branches the App can write. The reasons are in [ADR 0004](../adr/0004-factory-acts-as-one-github-app.md).

**Before you start**

- `.github/CODEOWNERS` and `.github/workflows/checks.yml` must be on `main`. GitHub reads the code owners from the PR's base branch.
- The four checks named below must have run on at least one PR. If a required check never runs, no PR can be merged.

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
- **Require status checks to pass**: add these four checks. Type each name exactly and click **+**. If GitHub offers a source for the check, choose **GitHub Actions**.
  - `check:all`
  - `Browser tests`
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

## 7. Check the result

- The App's installation page (your **Settings** > **Applications** > **Installed GitHub Apps** > **Configure**) lists only `ki-zeitalter/k-bot` and only the permissions from step 1.
- For runs on GitHub: the environment `factory` has three secrets, or five after [step 10](#10-allow-runs-on-github-to-generate-assets), and `main` as its only deployment branch rule.
- For Gemini: AI Studio shows the monthly spend cap for the project `k-bot-factory`, and automatic reload is off. For Claude: the Console shows the monthly spend limit for the workspace `k-bot-factory`.
- For runs on GitHub: there are five `FACTORY_` repository variables.
- `factory:implement`, `factory:implement-mac` and `factory:scan-mac` are the only labels starting with `factory:`.
- Four rulesets are active, and the confirmations in [step 6](#6-set-up-the-rulesets) succeeded.

## 8. Set up the Mac

Run these commands on the Mac, outside the Agent Dev Container, in a checkout of `main`.

1. On the settings page of the GitHub App, create a second private key, as in [step 2](#2-create-the-apps-key-and-install-the-app). Save the file outside the repository folder. If the terminal may not read it in Downloads (`EPERM`), move it to your home folder with Finder.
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

5. Let the Mac look for labelled tickets, now and after each restart:

   ```bash
   node scripts/factory/watch-tickets.ts install
   ```

   It ends with the message that the factory now works on tickets with the label `factory:implement-mac` or `factory:scan-mac`, and with the address of [the dashboard](operation.md#the-dashboard).

To try it, write a small ticket and give it the label `factory:implement-mac`. The dashboard at <http://localhost:4747> shows within about a minute that the ticket is being built.

## 9. Allow runs on the Mac to generate assets

Only needed for tickets with [a line `Assets:`](../software-factory.md#tickets-that-need-assets). Run the commands on the Mac, outside the Agent Dev Container, in a checkout of `main`.

1. At <https://fal.ai/dashboard/keys>, create a key that only the factory's runs on the Mac use, neither the one for your interactive sessions nor the one on GitHub. Give it only the `API` permissions and let it expire after at most 90 days. In the billing settings, check that automatic top-up is off.
2. Store the key and [the asset limit](configuration.md#the-asset-limit) for each run. The command asks for both and does not show the key:

   ```bash
   node scripts/factory/fal-key.ts store
   ```

When the key expires, repeat both steps. To revoke it, delete it at fal.ai, then run `node scripts/factory/fal-key.ts delete`.

## 10. Allow runs on GitHub to generate assets

Only needed for tickets with [a line `Assets:`](../software-factory.md#tickets-that-need-assets) and the label `factory:implement`. `FACTORY_AGENT` has to be `gemini`.

1. At <https://fal.ai/dashboard/keys>, create a key that only the factory's runs on GitHub use, neither the one for your interactive sessions nor the one on the Mac. Give it only the `API` permissions and let it expire after at most 90 days. In the billing settings, check that automatic top-up is off.
2. In the repo, open **Settings** > **Environments** > **factory**. Under **Environment secrets**, add two secrets with **Add environment secret**. Do not add them as repository secrets, which workflows on any branch could read:
   - `FACTORY_FAL_KEY`: the key
   - `FACTORY_ASSET_LIMIT_USD`: [the asset limit](configuration.md#the-asset-limit) for each run. Mind its format: two decimals, the last one not `0`.
3. To try it, write a small ticket with the line, for one asset, and give it the label `factory:implement`. The run ends with a PR that lists the asset under "Assets to judge".

When the key expires, create a new one and replace the secret. To revoke it, delete it at fal.ai, then delete both secrets: tickets with the line are then refused.

## 11. Get messages on your phone

Optional. The service on the Mac then also tells you on your phone [what its runs have done](operation.md#messages-on-your-phone). Run the command on the Mac, outside the Agent Dev Container, in a checkout of `main`.

1. In Telegram, open the chat with [@BotFather](https://t.me/BotFather), send `/newbot` and answer its questions. At the end, it shows the bot's token. Use the bot for nothing else.
2. Open the chat with your new bot and send it any message. A bot cannot write to you first.
3. Store the token. The command asks for it without showing it, lists who has written to the bot lately, and asks for your chat. Anybody can write to a bot, so make sure that the name is yours:

   ```bash
   node scripts/factory/telegram.ts store
   ```

   It sends a test message and stores the token and the chat in the keychain only if Telegram has accepted it.

The service uses the bot from the next message on. To change the bot, repeat the steps. To get no more messages, run `node scripts/factory/telegram.ts delete`.
