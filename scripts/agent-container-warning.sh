#!/bin/sh
# SessionStart hook: warns when Claude Code runs outside the Agent Dev Container.
#
# The Agent Dev Container limits access to host files outside the project (see ADR 0001).
# This hook cannot enforce container use; it makes a host session visible to the agent.
# POSIX sh, so it needs no runtime on the host.
[ "${AGENT_DEV_CONTAINER:-}" = 1 ] && exit 0
cat <<'JSON'
{"systemMessage": "WARNING: Claude Code is running OUTSIDE the Agent Dev Container. Team policy (ADR 0001) requires Claude Code on this repository to run inside it, so it cannot read host data outside the project. Exit and start it with `scripts/agent-container claude`.", "hookSpecificOutput": {"hookEventName": "SessionStart", "additionalContext": "This session runs outside the Agent Dev Container, against team policy (ADR 0001). Tell the user at the start of your first reply, and do not read files outside the repository."}}
JSON
