# Software Factory

The software factory builds a ticket without a human present. You write the ticket, read it and give it a label. An agent builds it in a sealed-off container, the factory checks the result, and you get a PR to review. Nothing is merged without you. It can also [look for weak spots in the architecture](#architecture-scans) of the game and file them as tickets.

- **This page**: how it works and how to use it
- [Setup](software-factory/setup.md): what to do once, on GitHub and on the Mac
- [Configuration](software-factory/configuration.md): all settings and where to change them
- [Operation](software-factory/operation.md): commands, logs, troubleshooting and the **[emergency procedure](software-factory/operation.md#emergency-procedure)**

This repo is public. Never write keys or amounts of money into tickets, commits or documentation.

## At a glance

```mermaid
flowchart TD
    ticket[You write a ticket and read it on GitHub] --> label{Which label?}
    label -->|factory:implement-mac| mac[Your Mac<br>Google subscription]
    label -->|factory:implement| github[GitHub Actions<br>paid API]
    mac --> prepare
    github --> prepare
    prepare[Prepare<br>reads the ticket] -->|not ready, or text by others| refused[Comment: refused]
    prepare --> agent[Agent<br>builds it in a container and commits]
    agent --> checks[Checks<br>tests, Repowise, protected files]
    checks --> publish[Publish<br>as the factory's GitHub App]
    publish -->|all checks passed| pr[PR for your review]
    publish -->|anything else| comment[Comment: what went wrong]
```

The label decides where a ticket is built and what that costs:

|                    | `factory:implement-mac`                                                                       | `factory:implement`                                     |
| ------------------ | --------------------------------------------------------------------------------------------- | ------------------------------------------------------- |
| Runs on            | the code owner's Mac                                                                          | GitHub Actions                                          |
| Uses               | the quota of the Google subscription; assets cost money                                       | an API key; each run costs money, and assets cost extra |
| Agent              | Gemini, in Google's agent CLI `agy`                                                           | Gemini, Claude or a fake agent for trials               |
| Starts             | within about a minute, if the Mac is awake and you are logged in                              | at once                                                 |
| Several tickets    | one after the other                                                                           | in parallel                                             |
| Limit              | the quota; if none is left, the ticket waits with its label. For assets, a limit for each run | a spend limit for each run, and another for assets      |
| Transcript and log | stay on the Mac                                                                               | public, on the Actions run                              |

A ticket with more than one `factory:` label is refused. To switch, replace the label. The third one, `factory:scan-mac`, builds nothing: it starts an [Architecture Scan](#architecture-scans).

Google asks for an API key for runs that nobody starts by hand. You start each run on the Mac with the label, but whether Google sees it that way is not certain; see [ADR 0007](adr/0007-subscription-runs-on-the-code-owners-mac.md).

## Using it

1. **Write a ticket** for one behaviour, with acceptance criteria, and say how to test it. [The size rule](#the-size-rule) says how big it may be.
2. **Read it on GitHub**, and its parent if it has one.
3. **Check that the factory may build it.** If it needs a file from [What agents may not change](#what-agents-may-not-change), give it the label `interactive-only` and build it in an interactive session.
4. **Apply one of the two labels.** This is your approval.
5. **Wait for the PR or a comment** by `k-bot-factory`. The label is then gone. On the Mac, [the dashboard](software-factory/operation.md#the-dashboard) shows what the agent is doing.
6. **Review the PR and merge it.** If there is a comment instead, it says what to do.

### Rules for humans

- **Applying the label is your approval.** It means that you have read the whole spec on GitHub, not in an editor or a chat, and judged it small enough for one run.
- **Read the parent spec too**, if the ticket has one. The run reads it as background.
- **Claude never applies a `factory:` label**, not even when asked to. In the Agent Dev Container it acts with your account, so GitHub cannot tell the two of you apart.
- **The label approves one version.** Later edits do not reach the run. To use them, wait for the run to end and apply the label again. The Mac refuses a ticket whose title or text was edited between the label and the start of the run.
- **Review the PR as you would a stranger's.** Nothing the factory writes is merged without a human. Its first lines say whether sub-agents did the agent's self-review. If not, or if the transcript shows none, the agent judged its own code, so review it yourself with `/code-review`.
- **If the comment says only that the run was blocked**, the model key, the fal.ai key or, on the Mac, the Google login was in the agent's commits or report. Nothing was pushed or attached. The agent had no reason to copy it, so [replace the key or end the login; the log of the run says which](software-factory/operation.md#emergency-procedure) and look at the ticket's text before you start another run.

### Tickets that need assets

If a ticket needs new or changed [assets](assets.md), name them in a line of its own, in lower case and separated by commas:

```text
Assets: supply-crate, door-sound
```

- **The line lets the run spend money** on fal.ai, up to [the asset limit](software-factory/configuration.md#the-asset-limit). Applying the label approves that, too. A line in the parent does not count.
- **It works with both labels.** On GitHub, the agent has to be `gemini`: the others refuse such a ticket.
- **Without the line**, an agent that needs an asset gives up.
- **Judge the assets before you merge.** The PR lists those that are new or changed. Check out its branch and run `npm run assets:view`.
- **A new run pays again** for assets that an earlier run made but did not get merged.

Before the first such ticket, store the factory's fal.ai key [on the Mac](software-factory/setup.md#9-allow-runs-on-the-mac-to-generate-assets) or [on GitHub](software-factory/setup.md#10-allow-runs-on-github-to-generate-assets).

### Architecture Scans

An [Architecture Scan](../GLOSSARY.md) looks for places where the architecture of the game causes friction. It changes no code. It files up to three Architecture Findings as tickets, and you decide what becomes of them.

1. **Create a ticket.** Its text can say what to focus on, such as "focus on large files". If you leave the text empty, the scan chooses its own focus. An instruction can only narrow the scan: it never looks at the factory or other scripts.
2. **Apply the label `factory:scan-mac`.** Your Mac runs the scan with the Google subscription, never with the paid API, and there is no schedule. It works on one ticket after the other, the oldest first, whether it builds or scans.
3. **Read the comment on the ticket.** It lists the new findings, and what was left out and why. The ticket is then closed.
4. **Triage the findings.** Each is a ticket of its own with the labels `architecture-finding` and `needs-triage`, and says how strong the scan rates it: `Strong` or `Worth exploring`. To have one built, read it, edit it if you like, and apply `factory:implement-mac` or `factory:implement`, as for any other ticket. To reject one, [close it as "not planned"](#rejecting-a-finding).

Some findings also have the label `interactive-only`. It means that the factory cannot build this finding, and a run would refuse it. The ticket says why:

- **It contradicts an ADR**, which the ticket names. Decide first whether to change the decision. If you do, change the ADR in a PR of your own, then remove the label to have the finding built.
- **It needs a file from [What agents may not change](#what-agents-may-not-change).** Build it in an interactive session. The factory adds the label by itself if the finding lists such a file, or names its path in backticks in the solution or the acceptance criteria, even if the agent did not ask for it. If the finding only mentions the file and does not have to change it, remove the label.

If a finding is too big for one run, its ticket describes only a first step that is useful by itself, and lists the later steps.

The ticket of a scan follows the same rules as one that the Mac builds: you wrote and last edited it, you applied the label, and its text has not changed since. [The reasons to refuse a ticket](#tickets-that-are-not-ready) apply, too, except those about assets: a scan makes none, and ignores a line `Assets:`. An Architecture Finding cannot itself start a scan.

| What happened                                                                                       | Findings filed         | The scan's ticket                                              |
| --------------------------------------------------------------------------------------------------- | ---------------------- | -------------------------------------------------------------- |
| The scan finished                                                                                   | up to three, or none   | A comment; closed as completed                                 |
| It was refused                                                                                      | none                   | A comment with the reason; stays open                          |
| The quota or the time ran out while the agent worked, the agent failed, or its result was not valid | none                   | A comment with the reason; stays open                          |
| A credential was in the result                                                                      | none                   | Only [that the run was blocked](#rules-for-humans); stays open |
| GitHub refused something while the findings were filed                                              | those before the error | A comment that names them; stays open                          |

In all these cases, the label is removed, and the scan never tries again by itself. To repeat it, apply the label again.

If the agent could not start, for example because the quota was already used up, there is no comment and the label stays: the scan waits, and [the Mac tries again every half hour](software-factory/operation.md#runs-on-the-mac).

The factory leaves out some findings, whatever the agent says. They do not count towards the three, and the comment names each with the reason:

- **Speculative ones**: those that the agent itself rates as `Speculative`
- **Text that a run would refuse**, such as [diagrams or hidden text](#whose-text-the-agent-reads)
- **A line `Assets:`**, because it would let the run that builds it spend money
- **One that came back, as the agent says, from a finding that was not done**, because a rejected or open one is never filed again

If more than three others remain, the factory files the first three in the agent's order, and the comment names the rest.

At most ten Architecture Findings can be open at the same time, whether they wait for you or are being built. With ten, a scan is refused before its agent starts. With fewer, it files no more than there is room for, counted again just before filing, and the comment names the rest. So build or reject some before you start the next scan.

#### Rejecting a finding

The tickets are the only memory of the scans. Each scan gets all earlier findings, and compares its own with them:

| State of a finding | On GitHub                                 | What later scans do                                                            |
| ------------------ | ----------------------------------------- | ------------------------------------------------------------------------------ |
| Open               | open                                      | They do not file it again                                                      |
| Done               | closed as completed, also by a merged PR  | They file it again only if the friction is back, with a link to the old ticket |
| Rejected           | closed as "not planned" or as a duplicate | They never file it again, even if the code around it has changed               |

- **To reject a finding**, close it as "not planned". The label `wontfix` alone does not count.
- **A reason is optional, but useful**: write it as a comment when you close the ticket. The last comment by a trusted author before it was closed is the reason. Scans then also leave out variations of the same idea. Without a reason, they only recognise the finding itself.
- **If three or more rejections share a reason**, the comment of a scan can suggest an ADR, which would settle the question for good. The factory checks that at least three of the findings it names were really rejected. The scan never writes an ADR.
- **To get a rejected finding back**, reopen its ticket. It is then open again and counts towards the ten. Scans do not file a second one.

Whether two findings are the same is the agent's judgement. If one comes back in other words, reject it with a reason.

A scan also gets your open tickets, so that it proposes nothing that is already planned. These are the ones that a trusted author wrote and last edited, without their comments and without tickets that started a scan.

### The size rule

A ticket is small enough if all three are true:

1. It describes **one behaviour that can be verified by itself**.
2. Its PR can be **reviewed in one sitting**.
3. The work **fits one context window** of the agent.

If in doubt, split the ticket and label the parts one after the other.

### Tickets that are not ready

A run also refuses a ticket, before the agent starts, if it

- **has open blockers**: wait until they are closed, or remove the relationship
- **has sub-issues**, open or closed: label those instead
- **already has an open PR from the factory**: merge or close it first. PRs from forks do not count.
- **also has another `factory:` label**: use only one of `factory:implement`, `factory:implement-mac` and `factory:scan-mac`.
- **has a line `Assets:`, but its agent cannot make assets**: use `factory:implement-mac`, or the agent `gemini` on GitHub
- **has a line `Assets:` that is not written as [described](#tickets-that-need-assets)**, or the fal.ai key or the asset limit is not stored: the comment says what to do
- **has the label `interactive-only`**: build it in an interactive session, or remove the label if the factory may build it after all

If GitHub does not fully answer these questions, the run fails and the label stays.

### When a run opens no PR

The run explains itself in a comment on the ticket and never tries again by itself. The comment names one of these outcomes:

| Outcome           | Meaning                                                                                                                                                 |
| ----------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `gave up`         | The agent could not finish the ticket, for example because an asset failed three times. The comment says why, what is missing and how to split the work |
| `limit reached`   | The agent reached its time or spend limit, the quota is used up, or the asset limit stopped a request. The comment says which                           |
| `error`           | The agent or the run broke, the agent left no valid result, or GitHub did not accept the result                                                         |
| `failed checks`   | The agent said that it is done, but `check:all` or a Repowise check failed or took too long                                                             |
| `refused changes` | The agent changed files that only humans may change. See below                                                                                          |

At the asset limit, only generation stops: the agent finishes and commits what it can without further assets, and the comment has its report. The run ends as `limit reached` even if the agent says that it is done. If no request was refused, the limit has no effect on the outcome.

For an agent with a relay, the relay reports the spend limit, and the agent cannot change that report. The same goes for the asset relay and the asset limit. Everything else about limits and errors comes from inside the agent's container, except for the time limit, and a manipulated agent could fake it. That gains it a wrong reason on the ticket, but never a PR.

If the agent committed anything, the commits are on the branch `factory/<ticket number>`, and you can continue there by hand. Otherwise nothing is pushed, and a branch with that name is from an earlier run. A new run always starts from the current `main` and replaces the branch.

After `refused changes`, nothing is pushed either. The comment lists the files, and the change is attached to the Actions run as `refused-changes.patch`, or stays in the folder of the run on the Mac. Read it before you apply it with `git am`, or with `git apply` if it contains no single commits.

## How it works

### What happens in a run

1. **Trust check**: decides whether the run starts at all. On GitHub, a second run for the same ticket then waits until the first has ended, and runs for different tickets work in parallel. Only one run per ticket can wait: a third replaces it. The Mac works on one ticket at a time.
2. **Prepare**: reads the ticket, or refuses it.
3. **Agent**: builds the factory image from `main` and checks it, installs the dependencies, lets the agent work and runs the checks. All of this except the build happens in containers. They reach the npm registry, and nothing else, with these exceptions:

   - **An agent with access of its own**, such as Claude: its container also reaches the hosts that `scripts/factory/agents.ts` lists for it.
   - **An agent that uses the relay**, such as Gemini and the fake agent: while it works, the relay runs in a second container, which reaches only the Gemini API and alone has the model key and the spend limit. The agent's container also reaches the relay. If the relay does not start, breaks or cannot tell what an answer cost, the run ends as `error`.
   - **An agent with a Google login**, on the Mac: `agy` reaches a few hosts of Google, but the commands it runs reach only the npm registry and cannot read the login ([ADR 0007](adr/0007-subscription-runs-on-the-code-owners-mac.md)).
   - **A run whose ticket has a line `Assets:`**: while the agent works, the asset relay runs in a container of its own, which reaches only fal.ai and alone has the fal.ai key and the asset limit. The agent's container also reaches this relay; on the Mac, only the agent's commands do, not `agy` itself. If the relay does not start or breaks, the run ends as `error` ([ADR 0008](adr/0008-factory-runs-generate-assets-through-a-relay.md)).

   The agent follows `scripts/factory/run-prompt.md`, which names the skills it has to read and wins over them. With the API, Gemini never gets the model key: its container has only a dummy, and `agy` cannot search the web, because the relay refuses that. Claude Code gets the model key, but the commands it runs do not get it in their environment; a command that searches for it can still find it. It loads neither the settings in `.claude/` nor any `CLAUDE.md`, because they are for work in the Agent Dev Container, and it has no web search, which would bypass the firewall.

4. **Publish**: starts after the last container has stopped, and only then gets the App's token. It opens the PR or reports to the ticket.

An Architecture Scan has the same stages, but its agent follows `scripts/factory/architecture-scan/prompt.md`, which names the skill `improve-codebase-architecture`. Commits by the agent are ignored, and there are no checks after it. Publish decides which findings are filed, and its token can only write issues.

On GitHub, a run ends after 75 minutes at the latest. The agent stage is stopped after 70, so that publish can still report. On the Mac, the agent always gets up to 60 minutes, and the checks come after that.

### Whose text the agent reads

The accounts in `scripts/factory/trusted-authors.json` on `main` are the trusted authors. Only they can start or re-run a run; for anyone else, a run on GitHub ends with a note in its log and leaves the label on the ticket, and the Mac refuses the ticket.

The agent gets only text that a trusted author wrote and last edited, with the exception below:

- **The ticket**, as it was when it was labelled. If somebody else wrote it, or last changed its title or body, the run refuses it.
- **Comments** from before the label. All others are left out, including those edited after the label.
- **The parent's title and body.** If it was edited after the label or by somebody else, the run refuses the ticket.

There is one exception: **an [Architecture Finding](../GLOSSARY.md)**, a ticket that the factory's own App wrote and that has the label `architecture-finding`. You can apply either label to it, or build it with the command. Its title and body count as trusted if only the App and trusted authors ever edited them. If anyone else did, the run refuses it, even if you edited it again later; copy what you want to keep into a ticket of your own. All other rules stay, so a trusted author has to apply the label. Other tickets by the App, all its comments, and a finding as the parent of another ticket are not trusted.

An Architecture Scan gets the texts of other tickets, too, by the same rules: [open tickets and earlier findings](#rejecting-a-finding), and the reasons for rejections, if a trusted author wrote and last edited them. Of a finding that anyone else edited, the agent learns only the number, the state and your reason, so it may file the same again. The finding still counts towards the ten.

The agent sees only what you see when you read the ticket on GitHub:

- **Removed**: HTML comments, even from code blocks; invisible characters; link definitions that nothing uses; the alternative text of images.
- **Refused, with the line**: text that GitHub may hide, such as other HTML with attributes, unknown tags, footnotes, link titles and diagrams, and code blocks whose end is not clear. Tags like `<string>` belong in backticks.
- **Not checked**: the addresses of links, which you see only when you point at them.

A refused run explains the reason on the ticket and removes the label. If you edited the ticket while applying the label, apply it again.

### What agents may not change

Changes to these files are refused, even if a later commit reverts them ([ADR 0004](adr/0004-factory-acts-as-one-github-app.md)). If a feature needs one, change it in a PR of your own first.

- **Protected paths**: `.github/`, `.devcontainer/`, `scripts/factory/`, the Repowise gate and the Agent Dev Container's scripts in `scripts/`, the tests in `scripts/tests/`, the check of [assets](assets.md) and the [model list](assets.md#the-model-list) in `scripts/assets/`, and the [exceptions](assets.md#exceptions) to the check in `assets/exceptions.json`
- **Instructions for agents**, in any folder: `CLAUDE.md`, `AGENTS.md`, `GEMINI.md`, `.claude/`, `.agents/`, `.agent/`, `.gemini/`, `.mcp.json`
- **Check settings**, in any folder: those of Oxlint, Prettier, TypeScript, Vite, Vitest, Playwright, Repowise and npm. `.gitignore` and `.editorconfig` belong to them, because Oxlint or Prettier obeys them.
- **`package.json`**, in any folder: everything except `dependencies` and `devDependencies`
- **Packages that build or check the project**: everything in `devDependencies` except `@types/*`, and all packages these need, in `package.json` and `package-lock.json`. Update them in a PR of your own.
- **Packages from elsewhere**: a new or updated package must come from the npm registry under its own name. Files, folders, git, URLs and aliases (`npm:`) are refused, and so is a package that installs a command the checks use, such as `oxlint` or `node`. An `npm-shrinkwrap.json` is refused, too, because npm prefers it to `package-lock.json`.

Other packages can be added, updated and removed, together with the changes that npm makes to the lockfile for it.

New comments that suppress a finding, skipped or focused tests, and code that Repowise leaves out as generated or copied are not refused, but count as failed checks. The log of the run lists them.

Skipped tests are also counted when `check:all` runs, because code can skip a test without looking like it. Only if there are any, the tests of the starting commit run as well, for comparison; that takes part of the time for the checks.

These rules bind only agents in a run. CI does not enforce them, so your own PRs are not affected. `node scripts/factory/agent-check.ts <starting commit>` checks the commits in the current repo.

### Which script checks what

| Script                  | Checks                                                                                                                                                         | Runs                                                                                                   |
| ----------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------ |
| `npm run check:all`     | The app: format, lint and types of the whole repo, assets, the tests in `tests/` and any others outside the two folders below, the build and the browser tests | On every PR and every push to `main`, by the agent in its two parts, and in the checks after the agent |
| `npm run check:factory` | The tests in `scripts/factory/tests/` and `scripts/tests/`: those of the factory, the asset scripts, the Repowise gate and the check settings                  | On every push to `main`, and on PRs that can affect them                                               |

A run leaves `check:factory` out, because it takes long and the agent may not change the code it tests. The agent may change packages, though, and that can break these tests: then the run opens a PR, and the check fails there.

Neither script runs `scripts/tests/agent-container.test.sh`. Run it by hand after a change to the Agent Dev Container.

In CI, the browser tests have a job of their own, `Browser tests`, which runs alongside the job `check:all`. That job runs everything else from both scripts. On a PR, `scripts/factory/needs-factory-tests.ts` decides about `check:factory`: it runs if the PR changes a protected path, instructions for agents, a check setting, a `package.json` or `package-lock.json`. The list is the one in `scripts/factory/refused-changes.ts`, so a path you add there counts here too. The log of the job gives the reason. If a factory test starts to use a file from elsewhere, add that file to the list.

### How it is protected

The agent reads text and runs code that could be manipulated, so the factory does not rely on its good behaviour:

- **A sealed-off container.** The agent sees only its copy of the repo and reaches only the hosts it needs. It has no access to GitHub.
- **Credentials out of reach.** With the API, only the relay has Gemini's key. On the Mac, only `agy` can read the Google login, not the commands it runs. Only the asset relay has the fal.ai key. Everything that would be published is searched for them.
- **Text by trusted people only**, in the version that was approved. The one exception is an [Architecture Finding](#whose-text-the-agent-reads), which the factory wrote and you labelled.
- **Its own guardrails are out of bounds.** The agent cannot change the factory, the checks or the instructions for agents.
- **An App with few rights.** It can write only branches under `factory/`, and `main` needs your approval.

The reasons are in the ADRs:

| ADR                                                              | Question                                                      |
| ---------------------------------------------------------------- | ------------------------------------------------------------- |
| [0003](adr/0003-factory-runs-in-three-stages.md)                 | Why does a run have three stages, and what may the agent do?  |
| [0004](adr/0004-factory-acts-as-one-github-app.md)               | Under whose name does it act, and what can it not change?     |
| [0005](adr/0005-runs-trust-text-by-author.md)                    | Whose text does the agent get?                                |
| [0006](adr/0006-relay-between-gemini-and-google.md)              | How are the costs of Gemini limited?                          |
| [0007](adr/0007-subscription-runs-on-the-code-owners-mac.md)     | How does it work with a subscription, and what are the risks? |
| [0008](adr/0008-factory-runs-generate-assets-through-a-relay.md) | How can a run generate assets, and what may that cost?        |

### Where the code is

| Path                                             | Content                                                                            |
| ------------------------------------------------ | ---------------------------------------------------------------------------------- |
| `.github/workflows/factory-implement.yml`        | The run on GitHub                                                                  |
| `scripts/factory/watch-tickets.ts`               | Looks for labelled tickets on the Mac and starts `build-ticket.ts`                 |
| `scripts/factory/reports.ts`                     | Decides what the service on the Mac tells the code owner, there and on their phone |
| `scripts/factory/build-ticket.ts`                | The run on the Mac                                                                 |
| `scripts/factory/ticket-build/`                  | What the stages do only to build a ticket                                          |
| `scripts/factory/architecture-scan/`             | What they do only for an Architecture Scan, and its prompt                         |
| `scripts/factory/{prepare,agent-run,publish}.ts` | The three stages                                                                   |
| `scripts/factory/agents/`                        | One adapter for each agent                                                         |
| `scripts/factory/relay/`                         | The relay between Gemini and Google, with the spend limit                          |
| `scripts/factory/asset-relay/`                   | The relay between an agent and fal.ai, with the asset limit                        |
| `scripts/factory/login/`                         | Protection of the Google login, and the attack that tests it                       |
| `.devcontainer/factory/`                         | The factory image                                                                  |
