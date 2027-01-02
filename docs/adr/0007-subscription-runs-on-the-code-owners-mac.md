# 0007. A Second Route Runs on the Code Owner's Mac with a Google Subscription

Runs through the Gemini API cost money per call. The code owner's Google subscription includes a quota for the same models in `agy`, but only for a personal login, which cannot be given to a GitHub-hosted runner in a supported way. So there is a second route: a run takes place on the code owner's Mac, and `agy` works there in the factory container with that login. The label `factory:implement`, the relay and the API key stay as they are, so that the code owner can switch at any time.

A label of its own, `factory:implement-mac`, starts these runs. A small program on the Mac asks GitHub every minute for tickets that have it. The first version had only a command that the code owner had to start for each ticket. It still exists, but on its own it did not give what the factory is for: to approve a ticket and then only review the PR.

The relay of [ADR 0006](0006-relay-between-gemini-and-google.md) cannot help here: Google forbids using such a login outside `agy`. The login is therefore inside the agent's container, and it reaches more than a model key does, including the account's Google Cloud projects. Two barriers protect it:

- **Two users.** `agy` runs as a user of its own. Every shell, `git` and any other program that it looks up by its name changes to the user `dev`, who cannot read the login. `.agents/` and `.agent/` are read-only, because `agy` starts programs named there by itself, as the user with the login. The repo around them is a mount, so that no command can move it away and create other folders.
- **Two proxies.** Nothing gets out except through a proxy that checks host names. The agent's commands may reach only the npm registry. Only `agy` may use the other one, which allows the few Google hosts it needs. `agy` encrypts a part of its TLS hello, so this proxy sees the host that is asked for, but cannot rule out that another service of Google answers.

## Considered Options

- **A self-hosted runner for the label**: needs no program of our own, but GitHub advises against such runners for public repos, because workflows of strangers could reach the Mac: a PR from a fork can change a workflow so that it asks for this runner. GitHub can hold such PRs until somebody approves them, but then one wrong click would expose the Google login and the App's key. Checked again on 2027-01-02 for Architecture Scans, with the same result; in a private repo, it would be different. Our program only asks for tickets and accepts nothing from outside.
- **Only the command**: the safest reading of Google's rules, but no automatic process.
- **One label and a setting that chooses the route**: a second label shows on the ticket what a run costs, and needs no change of the workflow.
- **Copying the login to GitHub's runners**: not supported by Google, and a login that works from any computer would be stored with a third party.
- **A separate Google account for the factory**: a leaked login would open an empty account. But the plan did not reach that account through family sharing, and a second plan costs extra.
- **Only the firewall of the other runs**: it allows addresses, and Google shares them among many services.
- **Signing in for every run**: no login would be left on the Mac, but it needs a browser each time.

## Consequences

- Google's staff ask for an API key for runs that nobody starts by hand. The code owner starts each run with the label, but the program does the rest unattended, so Google could see this differently and restrict the account. The code owner accepted this on 2026-12-28. If it happens, the command or the API remain.
- The label approves the ticket as in [ADR 0005](0005-runs-trust-text-by-author.md). With the command, the confirmation takes its place: it approves exactly the version shown.
- The program runs the scripts of `main` on the Mac without asking, outside a container. This is the same trust that GitHub's runners give `main`: only the code owner can merge, and agents cannot change these scripts ([ADR 0004](0004-factory-acts-as-one-github-app.md)).
- Each label starts the agent at most once. A run that could not start is tried again; one that broke off is reported on the ticket.
- If a run finds the login in its results, no other run starts until the login is revoked.
- When the quota is used up, the run ends as `limit reached`. It never switches to the API by itself, and AI credits stay off, so that this route cannot cost money unnoticed.
- **Addition of 2026-12-30:** a run can cost money after all, if its ticket has an `Assets:` line: then it may generate assets on fal.ai, up to the asset limit of the run ([ADR 0008](0008-factory-runs-generate-assets-through-a-relay.md)). The model itself still costs nothing.
- **Addition of 2027-01-02:** Architecture Scans use this route only, because the API is too expensive for them. They have no schedule: the code owner starts each one with the label `factory:scan-mac` on a ticket, so the risk with Google's rules stays the one accepted above.
- **Addition of 2027-01-02:** the program can also send messages to the code owner's phone through a Telegram bot of their own, if they have set one up. Telegram can read them, so they have only titles of tickets, how runs ended and the program's own errors. The bot's token is in the macOS keychain, outside the containers, and the program takes no commands from the bot.
- The run publishes as the factory's GitHub App ([ADR 0004](0004-factory-acts-as-one-github-app.md)), because text under the code owner's name would count as trusted. A second key of the App is in the macOS keychain, outside the container.
- The login stays on the Mac between runs, in a volume that only containers of this route mount. Google does not list it among the account's connected apps, so the factory has a command that revokes it.
- A flaw in `agy` or in the separation of the users could still expose the login. This is accepted, because only tickets by a trusted author reach the agent. The code owner's API project is in the same Google account and would be exposed, too.
- A program that `agy` starts by its path, and that is neither a shell nor `git`, runs as the user with the login. Version 1.6.4 did that with a Python of its own, for workflows; now it cannot unpack it, so there are no workflows. Each new version of `agy` has to be checked with `scripts/factory/check-login.ts`.
