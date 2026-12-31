# Agent Dev Container

Claude Code on this repository runs only inside the Agent Dev Container ([ADR 0001](adr/0001-agent-dev-container.md)), except in factory runs on GitHub ([ADR 0003](adr/0003-factory-runs-in-three-stages.md)). Your IDE and browser stay on the host; the agent, its tools and its `npm` installs run in the container.

| Area         | Behavior and limits                                                                                                                                                                                                                                                                                                            |
| :----------- | :----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Files        | The repository is mounted at the same absolute path as on the host. No host SSH keys, agent credentials or other repositories. Anything inside the repository, including git-ignored files, is visible to the agent.                                                                                                           |
| Dependencies | `node_modules` is a Linux-only named volume, separate from your host install. An empty `node_modules/` mount point appears on the host. Playwright browsers live in their own volume.                                                                                                                                          |
| Tools        | Node.js, npm, git, `gh`, Claude Code, Repowise (MCP server for Claude), Playwright's Chromium (headless, WebGL2 via SwiftShader).                                                                                                                                                                                              |
| Network      | Default-deny firewall. Allowed: DNS and TCP 443 to the hosts in `.devcontainer/firewall-allowlist.txt` (Claude, GitHub, npm, fal.ai including `api.fal.ai` for prices). Inbound: only the Vite dev server port. Playwright browser downloads are blocked inside; `setup`/`browsers` fetch them from the host side (see below). |
| Permissions  | No sudo. Managed settings disable bypass-permissions mode; individual approvals still apply.                                                                                                                                                                                                                                   |
| Git          | Commit, pull and push feature branches. The pre-push hook blocks pushes to `main` from the container; the server-side protection is in the [rulesets](software-factory/setup.md#6-set-up-the-rulesets).                                                                                                                        |
| GitHub       | `gh` and git use your repository-scoped PAT.                                                                                                                                                                                                                                                                                   |

## Prerequisites

| Host    | Requirements                                                                                                                    |
| :------ | :------------------------------------------------------------------------------------------------------------------------------ |
| macOS   | Podman (with a running `podman machine`) or Docker Desktop.                                                                     |
| Windows | WSL2 plus Docker Desktop (WSL integration enabled) or Podman. Clone the repository **inside WSL2** and run every command there. |

The launcher uses Podman if installed, otherwise Docker; override with `AGENT_ENGINE=docker|podman`. Give the engine **8 GiB of memory** (`podman machine stop && podman machine set --memory 8192 && podman machine start`, or Docker Desktop → Settings → Resources); parallel subagents run out of memory with less, and `up` warns below about 6 GiB.

## First-Time Setup

1. Create a fine-grained PAT at <https://github.com/settings/personal-access-tokens>:
   - Resource owner `ki-zeitalter`, repository access: only `ki-zeitalter/k-bot`
   - Permissions: Contents, Issues, Pull requests: read and write; Commit statuses, Actions: read
   - Expiration: at most 90 days
2. Start and prepare the container:
   ```bash
   scripts/agent-container up        # build and start; prints the firewall status
   scripts/agent-container setup     # npm install (Linux), Playwright browsers, pre-push hook, Repowise index + MCP
   scripts/agent-container gh-login  # paste the PAT, entered inside the container
   scripts/agent-container verify    # review every FAIL and SKIP
   ```
3. Run `scripts/agent-container claude` and log in with your company Claude account.

Logins, the fal.ai key with its limits, and dependencies live in named volumes and survive `down`/`up` and image rebuilds.

## Generating Assets: fal.ai Key and Limits

Only needed if you want agents to generate [assets](assets.md) in your sessions.

1. Create a key at <https://fal.ai/dashboard/keys>:
   - Permissions: only `API`
   - Expiration: at most 90 days
2. Leave the automatic top-up of your fal.ai balance off. The prepaid balance is the only hard limit on what can be spent.
3. Store the key and the default limit per Git branch, in US dollars:
   ```bash
   scripts/agent-container fal-login
   ```

Run `fal-login` again when the key expires; the limits of single branches are kept. To give one branch another limit:

```bash
scripts/agent-container fal-limit feature/crate 7.50
```

Key, limits and the record of spending are in the volume `k-bot-agent_fal-config`, mounted at `~/.config/fal`, and survive `down`/`up`. `npm run assets:generate` adds up what each branch has spent, across all sessions and worktrees. The agent can read and change all of this: the limits guard against mistakes, not against a manipulated agent. Keep the amounts out of the repository, issues and PRs.

## Daily Use

```bash
scripts/agent-container up       # start (rebuilds the image if .devcontainer/ changed)
scripts/agent-container claude   # arguments are passed through, e.g. --continue
scripts/agent-container shell    # shell in the container
scripts/agent-container verify   # isolation checks
scripts/agent-container down     # stop; volumes remain
```

Run `setup` again after `package-lock.json` changes; after a Playwright upgrade, `scripts/agent-container browsers` is enough. Do not start Claude Code from an IDE plugin on the host and assume it is containerized; a SessionStart hook warns when it runs outside.

**Watching the game:** start the dev server inside the container with `npm run dev` and open <http://localhost:5173> on the host. Set `AGENT_DEV_PORT` before `up` to use another host port. A dev server started directly on the host uses <http://localhost:5174> instead, because the running container occupies 5173 there. `npm run assets:view` starts the [asset viewer](assets.md#judging) on the same port.

**Checks:** `npm run check:all` checks the app: format, lint, types, assets, unit tests, build and browser tests. `npm run check:factory` runs the tests in `scripts/factory/tests/` and `scripts/tests/`: those of the factory, the asset scripts, the Repowise gate and the check settings. Run it too when you change one of these, `package.json` or `package-lock.json`; it takes several minutes. CI [decides by itself](software-factory.md#which-script-checks-what).

**Browser tests:** `npm run test:e2e` builds the app with its test hook and runs the Playwright tests headless inside the container; `npm run check:all` runs them after all other checks. `npx playwright test` alone tests the last test build, which may be outdated. `npm run screenshot -- --steps 60` saves `screenshots/app.png` after 60 Simulation Steps. None of them needs the dev server or its port. Chromium renders WebGL2 in software (SwiftShader), so three.js scenes work, slower than on a GPU; keep performance measurements on the host. Only Chromium is installed.

**Repowise:** `setup` builds the index (`.repowise/`, not committed) and registers the MCP server; the post-commit hooks keep it current. `repowise init` also generated `.claude/CLAUDE.md`, `.github/copilot-instructions.md` and `.vscode/` files. `node scripts/repowise-gate.ts origin/main HEAD` runs the required check on your commits. It insists on the version in `scripts/repowise-version`; when changing that, also change the version and date in the `Dockerfile` and the date in `.github/actions/install-repowise`, then rebuild the container.

## Good to Know

- **Why browsers are installed from outside:** Playwright downloads them via `storage.googleapis.com`. Allowlisting it would open all of Google Cloud Storage to the agent. `scripts/agent-container browsers` instead starts a one-off container without the firewall that mounts only the browsers volume and runs the official `playwright@<project version>` from npm; no repository code runs there.

- **A blocked host the agent needs** (documentation site, CDN for assets, Playwright browser download): add it to `.devcontainer/firewall-allowlist.txt` in a PR, then `scripts/agent-container up`.
- **Merging to `main` and releases** stay with you. Agents push feature branches and open pull requests; `main` takes no direct pushes from anyone once its [rulesets](software-factory/setup.md#6-set-up-the-rulesets) are active.
- **The software factory** builds its image on this one, with its own settings in `.devcontainer/factory/` and the hosts each container may reach in `scripts/factory/` ([what happens in a run](software-factory.md#what-happens-in-a-run)). None of this applies to the Agent Dev Container.
- **Tests** for the hooks and firewall run without a container: `scripts/tests/agent-container.test.sh`. No `npm` script and no CI job runs them.
- **Reset everything** (logins, fal.ai key, limits and record of spending, dependencies): `scripts/agent-container down`, then `podman volume rm` / `docker volume rm` the `k-bot-agent_*` volumes.
- **VS Code Dev Containers / attaching an IDE** to the container is out of scope and not verified as safe.
