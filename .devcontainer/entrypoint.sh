#!/usr/bin/env bash
# Entrypoint of the Agent Dev Container (ADR 0001). Runs as root; developer processes are
# started separately with `exec --user dev` and never get root or sudo.
set -euo pipefail

LIB=/usr/local/lib/agent-container
READY=/run/agent-container-ready
rm -f "$READY"

# Named volumes start out root-owned with Docker; hand them to the developer user.
for dir in /home/dev/.claude /home/dev/.config/gh /home/dev/.config/fal \
    /home/dev/.cache/ms-playwright "${AGENT_WORKSPACE:?}/node_modules"; do
    if [[ -d "$dir" && "$(stat -c %u "$dir")" != "$(id -u dev)" ]]; then
        chown dev "$dir"
    fi
done

"$LIB/firewall.sh" init

touch "$READY"

# Keep allowlisted addresses current (CDN addresses change); additions only.
while true; do
    sleep 10
    "$LIB/firewall.sh" refresh || echo "firewall: refresh failed" >&2
done
