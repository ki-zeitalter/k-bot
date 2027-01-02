# Running the software factory

What to look at while the factory works, what to do if it does not, and how to stop it. [Software Factory](../software-factory.md) explains the daily use.

- [Runs on GitHub](#runs-on-github)
- [Runs on the Mac](#runs-on-the-mac)
- [Troubleshooting](#troubleshooting)
- [Emergency procedure](#emergency-procedure)

## Runs on GitHub

Each run is under **Actions** > **Factory implement**, with its log. The transcript of the agent and a refused change are attached to it. Everybody can read them.

To cancel a run, open it and click **Cancel workflow**. Nothing is published then, and the label stays: remove it by hand before you apply it again.

## Runs on the Mac

A service of macOS looks for open tickets with the label `factory:implement-mac` or `factory:scan-mac` while you are logged in and the Mac is awake. During a run, it keeps the Mac from falling asleep by itself, but not if you close the lid. It works from its own copy of `main`, so what you have checked out does not matter. While no ticket waits, it looks for a new `main` every ten minutes and restarts itself with it.

- **A ticket waits with its label** while the Mac is asleep or switched off, and if a run cannot start, for example because the quota is used up. The Mac then shows a message and tries again every half hour. To stop waiting, remove the label.
- **A run whose agent has started is never repeated by itself.** It removes the label and explains on the ticket why there is no PR or no result of the Architecture Scan.

### The dashboard

While the service is installed, <http://localhost:4747> shows what it is doing. The page follows a run by itself; there is nothing to reload.

- **At the top**: what the service is working on, when it last got an answer from GitHub, and how much quota was left when a run last checked it. If a run could not start or its result could not be published, the reason is here, too, with the time of the next try if the ticket still has its label.
- **On the left**: tickets that wait with their label, and all runs whose folder still exists, also those started by command.
- **On the right**: the stages of the selected run and what the agent does: its messages, the commands with their output, and the files that it reads and writes. An Architecture Scan is marked as such, has no stage "Checks", and links to the Architecture Findings that it has filed. `agy` does not report what it thinks, nor what it writes into a file. **Raw log** has everything as text.

Only this Mac can open the page. It shows things, but cannot start or cancel anything. The Google login is hidden if it appears in a text.

At the end of each run that a label started, the Mac also shows a message.

### Messages on your phone

After [step 11 of the setup](setup.md#11-get-messages-on-your-phone), a Telegram bot sends you a message in these cases. A run that you start by command sends none.

| Message                                                 | When                                                                                                                                       | Link       |
| ------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------ | ---------- |
| ✅ PR ready                                             | A run has opened a PR                                                                                                                      | The PR     |
| ❌ and how the run ended                                | A run has ended without a PR                                                                                                               | The ticket |
| ⚠️ "could not be built", "The Architecture Scan failed" | A run could not start, or its result could not be published; or a scan has ended without a result. The message comes once, not at each try | The ticket |
| 🔎 and the number of Architecture Findings              | An Architecture Scan has ended                                                                                                             | The ticket |
| ⚠️ "The factory has a problem"                          | The service could not work for 30 minutes, for example because Podman does not run                                                         | None       |
| 👍 "The factory works again"                            | Such a problem is over. Without a network, this may be the only message that arrives                                                       | None       |

- **No message comes** while the Mac is asleep or switched off, or if the service itself has ended. Silence does not mean that all is well.
- **If Telegram cannot be reached**, the service tries five times, a minute apart. Then it drops the message and writes it into `watch.log`. Runs go on meanwhile.
- **Telegram can read the messages**, because chats with bots are not end-to-end encrypted. They have the titles of tickets and the service's own errors, but no logs.

### Commands and files

Run the commands in a checkout of `main`, outside the Agent Dev Container:

| Command                                                | What it does                                                                                                                                      |
| ------------------------------------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------- |
| `node scripts/factory/watch-tickets.ts install`        | Starts the service, also after a restart. Repeat it after changing the version of Node or moving Podman, but not during a run, which it would end |
| `node scripts/factory/watch-tickets.ts uninstall`      | Ends the service, with a run that is going on                                                                                                     |
| `node scripts/factory/google-login.ts check`           | Checks the login and shows how much quota is left                                                                                                 |
| `node scripts/factory/google-login.ts sign-in`         | Signs in, if there is no login                                                                                                                    |
| `node scripts/factory/google-login.ts revoke`          | Ends the login at Google and deletes it here                                                                                                      |
| `node scripts/factory/fal-key.ts store`                | Asks for the fal.ai key and [the asset limit](configuration.md#the-asset-limit), and replaces what is stored                                      |
| `node scripts/factory/fal-key.ts delete`               | Deletes both here. The key stays valid at fal.ai                                                                                                  |
| `node scripts/factory/telegram.ts store`               | Asks for the token of your Telegram bot and your chat, sends a test message, and replaces what is stored                                          |
| `node scripts/factory/telegram.ts delete`              | Deletes both here. The token stays valid at Telegram                                                                                              |
| `node scripts/factory/build-ticket.ts <ticket number>` | Builds one ticket without a label, after you have confirmed its text. It cannot start an Architecture Scan                                        |

The files of the factory are in `~/.k-bot-factory`:

| Path                    | Content                                                                                                                                                 |
| ----------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `watch.log`             | What the service does. To follow it: `tail -f ~/.k-bot-factory/watch.log`                                                                               |
| `logs/`                 | The log of each run that a label started                                                                                                                |
| `runs/`                 | A folder for each run and each attempt to start one. `log.jsonl` in it has the output with times, `run/attachments/` the transcript and refused changes |
| `main/`                 | The service's copy of `main`. Do not work in it: changes are lost                                                                                       |
| `status.json`           | What the service is doing now, for the dashboard                                                                                                        |
| `said.json`             | Which problem the service has already reported, so that it does not repeat itself after a restart                                                       |
| `messages.json`         | Messages that still have to be sent to your phone                                                                                                       |
| `started/`              | For which label a ticket was last started, so that no label starts the agent twice                                                                      |
| `login-may-have-leaked` | Is there only after a run found the login in its results. `google-login.ts revoke` removes it                                                           |

Nothing is deleted by itself. Remove old folders in `runs/` and files in `logs/` when you no longer need them.

### Building a ticket by command

`build-ticket.ts` is for a ticket that you want to watch, or if you do not want the service. Use only one way for a ticket: a label or this command. It shows the ticket and starts after you confirm; the agent gets exactly the text shown. If it refuses a ticket, it says so only in the terminal. It refuses to start if `scripts/`, `.devcontainer/` or `package-lock.json` differ from `main` on GitHub.

Ctrl-C cancels the run. Until the agent and the checks have ended, nothing is published then. Later, look for a branch or a PR that is already there.

## Troubleshooting

**On the Mac**, look at [the dashboard](#the-dashboard) first. If it does not say enough, look at the end of `watch.log`, then at the newest file in `logs/`.

| What you see                                                     | What it means and what to do                                                                                                                                                                                                                                                                                    |
| ---------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Nothing happens, and `watch.log` does not mention the ticket     | The label is neither `factory:implement-mac` nor `factory:scan-mac`, the ticket is closed, or the Mac was asleep. The dashboard says when the service last asked GitHub: if that is more than two minutes ago, and it shows neither a run nor a problem, run `install` again                                    |
| The dashboard does not open                                      | The service is not installed or has just restarted, or another program uses port 4747: `watch.log` then says "The dashboard did not start". Runs go on without it                                                                                                                                               |
| "could not be built", "The Architecture Scan … failed"           | The run did not start, or its result could not be published. The log of the run says why. If the ticket still has its label, the Mac tries again every half hour                                                                                                                                                |
| "The quota is used up"                                           | Before the agent has started, the ticket keeps its label and is built later. During a run, the outcome is `limit reached`: apply the label again later. To build a ticket with the paid API, replace the label by `factory:implement`                                                                           |
| "has AI credits, which a run could spend"                        | Runs are possible only without credits, because `agy` does not say whether it would spend them                                                                                                                                                                                                                  |
| "There is no login that gives access"                            | Run `google-login.ts sign-in`. If it says that there already is a login, run `revoke` first                                                                                                                                                                                                                     |
| "podman is not running", "does not answer"                       | The service starts Podman's machine by itself. If that fails, try `podman machine start` in a terminal and read its message                                                                                                                                                                                     |
| "Another run is still going on"                                  | Only one run, sign-in or check at a time is possible. Wait until it has ended                                                                                                                                                                                                                                   |
| "The key of the GitHub App could not be read"                    | Unlock the keychain and allow `security` to use the item `k-bot-factory-app`. If the item is missing, store the key again: [step 8](setup.md#8-set-up-the-mac)                                                                                                                                                  |
| "the factory's fal.ai key and the asset limit could not be read" | The ticket has a line `Assets:` and was refused. Unlock the keychain, or store both: [step 9](setup.md#9-allow-runs-on-the-mac-to-generate-assets). Then apply the label again                                                                                                                                  |
| "The asset relay did not start"                                  | The log says why, usually that a host of fal.ai was not found or reached. Apply the label again                                                                                                                                                                                                                 |
| The relay says that fal.ai answered with status 401              | The fal.ai key has expired or was deleted. Create and store a new one: [step 9](setup.md#9-allow-runs-on-the-mac-to-generate-assets)                                                                                                                                                                            |
| "The agent may have read the fal.ai key"                         | See [If the fal.ai key may have leaked](#if-the-falai-key-may-have-leaked)                                                                                                                                                                                                                                      |
| "An earlier run found the Google login in its results"           | See [If the Google login may have leaked](#if-the-google-login-may-have-leaked)                                                                                                                                                                                                                                 |
| No messages on your phone                                        | `watch.log` says why a message was not sent. "could not be read from the keychain": unlock it. If it says nothing, no bot is stored: do [step 11](setup.md#11-get-messages-on-your-phone). "Unauthorized": the token was revoked, store the new one. "bot was blocked by the user": unblock the bot in Telegram |
| The ticket says that the run broke off                           | The Mac was switched off or the service ended during the run. Apply the label again                                                                                                                                                                                                                             |

**On GitHub**, look at the log of the run under **Actions**.

| What you see                                                   | What it means and what to do                                                                                                                                                                                                                    |
| -------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| No run, or only the trust check                                | The label was applied by somebody who is not in `trusted-authors.json`                                                                                                                                                                          |
| "These settings are missing or invalid"                        | Correct the settings named there: [Configuration](configuration.md#runs-on-github). Then remove the label and apply it again                                                                                                                    |
| "has no secret `FACTORY_FAL_KEY`" or `FACTORY_ASSET_LIMIT_USD` | The ticket has a line `Assets:` and was refused. Add the secret: [step 10](setup.md#10-allow-runs-on-github-to-generate-assets). Then apply the label again                                                                                     |
| "The asset limit … is not written as"                          | Correct the secret `FACTORY_ASSET_LIMIT_USD`: [its format](configuration.md#the-asset-limit). Then apply the label again                                                                                                                        |
| "The asset relay did not start"                                | The log says why, usually that a host of fal.ai was not found or reached. If the step "Check the factory container" has failed, the comment says only that the agent stage failed, and the log "The relay did not start". Apply the label again |
| The relay says that fal.ai answered with status 401            | The fal.ai key has expired or was deleted. Create a new one and replace the secret: [step 10](setup.md#10-allow-runs-on-github-to-generate-assets)                                                                                              |
| "The agent may have read the fal.ai key"                       | See [If the fal.ai key may have leaked](#if-the-falai-key-may-have-leaked)                                                                                                                                                                      |
| The label stays although no run is active                      | The run ended before it could publish. Remove the label by hand before you apply it again                                                                                                                                                       |
| `error`, and the transcript says that the model is unknown     | `agy` no longer accepts the model. See [`gemini-helium` with a key](setup.md#3-create-the-environment-and-the-model-key)                                                                                                                        |

What the outcomes on the ticket mean is in [When a run opens no PR](../software-factory.md#when-a-run-opens-no-pr).

## Emergency procedure

Use it if a key may have leaked, the factory posts or pushes something it should not, or runs start that you did not start. Keep to this order: stop first, clean up last. Assume that anything that was public for a moment has been copied; deleting it does not make a key safe again.

1. **Stop the factory.** On the Mac, run `node scripts/factory/watch-tickets.ts uninstall`. For GitHub, disable the workflow: in the repo, open **Actions**, click **Factory implement** in the left sidebar, open the **...** menu and click **Disable workflow**. This does not stop runs that have already started: open each queued or running one and click **Cancel workflow**.
2. **Revoke the model key, the fal.ai keys, and on the Mac the login.** See below for [the login](#if-the-google-login-may-have-leaked) and [the fal.ai keys](#if-the-falai-key-may-have-leaked). For Gemini, open [API keys](https://aistudio.google.com/api-keys) in AI Studio and delete the factory's key; it can take a few minutes until it stops working. For Claude, open [API keys](https://platform.claude.com/keys/api-keys) in the Console and delete the key `k-bot-factory`. **Disable** also stops it, but can be undone.
3. **Suspend the App.** Click your profile picture, then **Settings** > **Applications** > **Installed GitHub Apps** > **Configure** next to the App > **Suspend**.
4. **Delete what was published**: the comment, or the PR's branch after closing the PR. If the text is in a log or an attached file, delete the Actions run: **...** menu next to the run > **Delete workflow run**. Save what you need for the investigation first, outside the repo.

To start again after finding the cause:

1. If the App key may have leaked, create a new one, replace the secret `FACTORY_APP_PRIVATE_KEY`, and delete the old key on the page where you created it ([step 2](setup.md#2-create-the-apps-key-and-install-the-app)). The Mac has a key of its own, see [step 8](setup.md#8-set-up-the-mac).
2. Create a new model key as in [step 3](setup.md#3-create-the-environment-and-the-model-key) and replace the secret `FACTORY_MODEL_KEY`.
3. Unsuspend the App on the page where you suspended it.
4. Open **Factory implement** under **Actions** and click **Enable workflow**.
5. Remove `factory:implement`, `factory:implement-mac` and `factory:scan-mac` from tickets that still have them. On the Mac, run `watch-tickets.ts install` again.

### If the Google login may have leaked

1. End a run that is going on: with Ctrl-C, or with `watch-tickets.ts uninstall` if it was started by label.
2. End the login. This may also sign you out of `agy` elsewhere:

   ```bash
   node scripts/factory/google-login.ts revoke
   ```

3. If the command says that the login was **not** revoked, it may still be valid: try again until it works. Google does not list this login among the connected apps. Also change the password of the Google account and check its recent activity, but do not rely on that alone, because it may not end the login.

If the App's key may have leaked, delete it on the settings page of the App.

### If the fal.ai key may have leaked

The Mac and GitHub have a key each. If you do not know which one it is, do this for both.

1. Delete the key at <https://fal.ai/dashboard/keys>. Only this makes it useless: `fal-key.ts delete` removes it only from the Mac, and deleting the secret only from GitHub.
2. Look at the usage there for requests that no run has sent.
3. Create and store a new key as in [step 9](setup.md#9-allow-runs-on-the-mac-to-generate-assets) for the Mac or [step 10](setup.md#10-allow-runs-on-github-to-generate-assets) for GitHub. If runs are to generate no more assets, run `node scripts/factory/fal-key.ts delete` or delete the two secrets instead. Tickets with a line `Assets:` are then refused.

### If the token of the Telegram bot may have leaked

Whoever has it can write to you as the bot and read what you write to it, but cannot reach the factory.

1. In the chat with [@BotFather](https://t.me/BotFather), send `/revoke` and choose the bot. The old token is then useless. `telegram.ts delete` removes it only from the Mac.
2. Write any message to the bot and store the new token with `node scripts/factory/telegram.ts store`.
