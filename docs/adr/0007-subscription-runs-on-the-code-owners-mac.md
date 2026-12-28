# 0007. A Second Route Runs on the Code Owner's Mac with a Google Subscription

Runs through the Gemini API cost money per call. The code owner's Google subscription includes a quota for the same models in `agy`, but only for a personal login, which cannot be given to a GitHub-hosted runner in a supported way. So there is a second route: the code owner starts a run with a command on their Mac, and `agy` works there in the factory container with that login. The label, the relay and the API key stay as they are, so that the code owner can switch at any time.

The relay of [ADR 0006](0006-relay-between-gemini-and-google.md) cannot help here: Google forbids using such a login outside `agy`. The login is therefore inside the agent's container, and it reaches more than a model key does, including the account's Google Cloud projects. Two barriers protect it:

- **Two users.** `agy` runs as a user of its own. Every shell, `git` and any other program that it looks up by its name changes to the user `dev`, who cannot read the login. `.agents/` and `.agent/` are read-only, because `agy` starts programs named there by itself, as the user with the login. The repo around them is a mount, so that no command can move it away and create other folders.
- **Two proxies.** Nothing gets out except through a proxy that checks host names. The agent's commands may reach only the npm registry. Only `agy` may use the other one, which allows the few Google hosts it needs. `agy` encrypts a part of its TLS hello, so this proxy sees the host that is asked for, but cannot rule out that another service of Google answers.

## Considered Options

- **Starting these runs by label, on a self-hosted runner**: keeps one way to start, but Google's staff ask for an API key for runs that nobody starts by hand, and GitHub advises against self-hosted runners for public repos.
- **Copying the login to GitHub's runners**: not supported by Google, and a login that works from any computer would be stored with a third party.
- **A separate Google account for the factory**: a leaked login would open an empty account. But the plan did not reach that account through family sharing, and a second plan costs extra.
- **Only the firewall of the other runs**: it allows addresses, and Google shares them among many services.
- **Signing in for every run**: no login would be left on the Mac, but it needs a browser each time.

## Consequences

- The command shows the ticket and starts after the code owner confirms. That confirmation takes the place of the label in [ADR 0005](0005-runs-trust-text-by-author.md): it approves exactly the version shown.
- When the quota is used up, the run ends as `limit reached`. It never switches to the API by itself, and AI credits stay off, so that this route cannot cost money unnoticed.
- The run publishes as the factory's GitHub App ([ADR 0004](0004-factory-acts-as-one-github-app.md)), because text under the code owner's name would count as trusted. A second key of the App is in the macOS keychain, outside the container.
- The login stays on the Mac between runs, in a volume that only containers of this route mount. Google does not list it among the account's connected apps, so the factory has a command that revokes it.
- A flaw in `agy` or in the separation of the users could still expose the login. This is accepted, because only tickets by a trusted author reach the agent. The code owner's API project is in the same Google account and would be exposed, too.
- A program that `agy` starts by its path, and that is neither a shell nor `git`, runs as the user with the login. Version 1.6.4 did that with a Python of its own, for workflows; now it cannot unpack it, so there are no workflows. Each new version of `agy` has to be checked with `scripts/factory/check-login.ts`.
