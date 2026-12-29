# 0001. Claude Code Runs Only in the Agent Dev Container

## Context

Company policy requires coding agents to run in a sandbox, so that they can never read sensitive data outside the project. Run directly on a developer machine, Claude Code can read everything the developer can, including other repositories, SSH keys, cloud credentials and the transcripts of other Claude Code projects. The team works on macOS and Windows with Podman or Docker. This repository is a three.js game built with Node.js tooling (npm, Vite), tested in the browser with Playwright, and navigated by agents through Repowise.

The concept is taken over from the Agent Dev Container of `bit-ki-plattform` (its ADR 0050) and reduced to this stack: no infra services, no backend secrets, Claude Code only.

## Decision

- Claude Code on this repository runs only inside the **Agent Dev Container** (`.devcontainer/`, started via `scripts/agent-container`), except in factory runs on GitHub ([ADR 0003](0003-factory-runs-in-three-stages.md)). The container mounts the repository and named dependency and login volumes, not other host repositories or host agent credentials.
- **Container, not Claude Code's built-in sandbox.** The built-in sandbox isolates only Bash commands (Claude's own file tools are governed by permission rules that settings can loosen) and does not run on native Windows.
- **Agent in the container, IDE and browser on the host.** The repository is mounted at the same absolute path as on the host, so git worktrees, hook paths and printed file paths work on both sides.
- **Linux `node_modules` in a named volume.** esbuild, rollup and other native dependencies are platform-specific; host and container keep separate installs.
- **The Vite dev server port (5173) is published to the host's loopback only** and is the only inbound port the firewall accepts, so the developer can watch the game the agent runs.
- **Repowise in the image** (installed with `uv`, which brings its own Python), indexed and registered as Claude Code MCP server by `setup`.
- **Playwright's system libraries in the image, its browsers in a volume.** The browsers must match the project's Playwright version, so `setup` installs them, not the image build. Headless Chromium renders WebGL2 through SwiftShader without a GPU. The container gets 1 GiB of `/dev/shm`.
- **Playwright browsers are downloaded outside the firewall.** They come from `cdn.playwright.dev`, which redirects to `storage.googleapis.com`; allowlisting that would open every Google Cloud Storage bucket (an exfiltration path). Instead, `scripts/agent-container browsers` runs a one-off container from the same image without the firewall that mounts only the browsers volume (no repository, no logins) and runs only the official `playwright` npm package. The version is read from the agent-writable `node_modules`, so only a plain `x.y.z` is accepted.
- **Default-deny egress firewall** (nftables, applied as root at start, no sudo for the developer user): IPv4 allowlist on TCP 443 (`.devcontainer/firewall-allowlist.txt`), DNS to the container's resolvers, everything else rejected, including the gateway to the host and all IPv6. The firewall fails closed: if it cannot be set up or its self-test fails, the container does not start.
- **GitHub access via a per-developer fine-grained PAT scoped to `ki-zeitalter/k-bot`** (contents, issues, PRs write; statuses, actions read), used by both `gh` and git over HTTPS. No SSH keys in the container.
- **Bypass permissions mode is disabled** in the container via managed settings; the container is an additional layer, not a reason to drop permission prompts.

## Consequences

- The policy is enforced by team rule plus a `SessionStart` warning hook, not technically: anyone can still run `claude` on the host. Real enforcement needs IT-managed settings or MDM.
- Pushes to `main` from the container are blocked only on the client (pre-push hook installed by `setup`). On the server, rulesets protect it once they are set up ([ADR 0004](0004-factory-acts-as-one-github-app.md), [setup](../software-factory/setup.md)).
- A leaked repository PAT grants write access to this repository; it is scoped to this repository and expires within 90 days.
- Allowlisted hosts are resolved to IP addresses and refreshed every ten seconds; addresses stay allowed until restart, and hosts sharing an IP with an allowlisted host (CDNs) may be reachable. Allowlist changes go through a PR.
- The agent can read the developer's fal.ai key and change the spending limits, because both are in a volume of the container (`scripts/agent-container fal-login`). The key has only `API` permissions and expires within 90 days, and the prepaid balance without automatic top-up is the hard limit.
- Secrets inside the repository are not masked. Keep them out of the working tree (`.env*` is git-ignored but still visible to the agent); if the game later needs real secrets, add a mask like `bit-ki-plattform`'s `backend/.env` mask.
- The agent cannot install Playwright browsers itself; after a Playwright upgrade the developer runs `scripts/agent-container browsers` (or `setup`) on the host. Other dependencies that download binaries at install time need allowlist additions or the same treatment.
- The image's Chromium system libraries come from the latest Playwright at build time; a much older or newer project version may need a rebuild with `--build-arg PLAYWRIGHT_VERSION`.
- `repowise init` also writes agent instruction files (`.claude/CLAUDE.md`, `.github/copilot-instructions.md`, `.vscode/`) and git hooks (post-commit, post-merge, post-rewrite). The hooks run in the background and do nothing where `repowise` is not installed, so host commits are unaffected; the index in `.repowise/` is not committed.
- Host-level Claude settings, skills and MCP servers do not apply in the container; each developer logs in to Claude and `gh` in separate container volumes.
- Windows developers must clone inside WSL2.
- Tested on macOS with Podman (applehv) on Apple Silicon, including the Playwright WebGL2 check; Docker Desktop and WSL2 are not yet verified. `podman-compose` does not recreate a running container on image changes, so `up` always recreates it (volumes stay).
