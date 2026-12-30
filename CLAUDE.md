# k-bot

## Agent skills

### Issue tracker

Issues are tracked in GitHub Issues on `ki-zeitalter/k-bot`, using the `gh` CLI. See `docs/agents/issue-tracker.md`.

### Triage labels

This repo uses the five default triage labels: `needs-triage`, `needs-info`, `ready-for-agent`, `ready-for-human`, `wontfix`. See `docs/agents/triage-labels.md`.

### Domain docs

Single-context: one `GLOSSARY.md` and `docs/adr/` at the repo root. See `docs/agents/domain.md`.

### Assets

Before making or replacing an asset (model, texture, image, sound), read `.agents/skills/make-asset/SKILL.md`, a plain file for any agent: the steps from prompt to PR, the style description and the retry rules. `docs/assets.md` is the reference for the commands.

## Agent Dev Container

Claude Code runs only inside the Agent Dev Container (`scripts/agent-container`), except in factory runs (ADR 0003). See `docs/agent-container.md` and `docs/adr/0001-agent-dev-container.md`. Hosts outside `.devcontainer/firewall-allowlist.txt` are unreachable; ask the user to add one rather than working around the firewall. Playwright browsers cannot be downloaded inside the container: if they are missing or outdated, ask the user to run `scripts/agent-container browsers` on the host.
