#!/usr/bin/env bash
# Entrypoint of the factory image. Sets up the firewall as root, then runs the command it is given
# as the user `dev`, without any privileges, and ends with its exit code. The container ends with
# it, and so does everything the command started. If the firewall fails, the command does not run.
#
# FIREWALL_HOSTS lists the hosts this container may reach on TCP 443, separated by spaces;
# scripts/factory/container.ts sets it. Without any, the firewall does not start. FIREWALL_RELAY,
# FIREWALL_ASSET_RELAY and FIREWALL_INBOUND_PORT are described in firewall.sh. Without the last one,
# nobody can connect to this container. The command finds the URL of the asset relay (ADR 0008) in
# ASSET_RELAY_URL.
#
# With LOGIN_HOSTS, the command may have a Google login, and login/start.sh takes over.
set -uo pipefail

LIB=$(cd -- "$(dirname -- "$0")" && pwd -P)

[[ -z "${LOGIN_HOSTS:-}" ]] || exec "$LIB/login/start.sh" "$@"

# Always replaces the list in the image, which is that of the Agent Dev Container.
write_allowlist() { tr ' ' '\n' <<< "${FIREWALL_HOSTS:-}" > "$LIB/firewall-allowlist.txt"; }

export FIREWALL_RELAY="${FIREWALL_RELAY:-}" FIREWALL_ASSET_RELAY="${FIREWALL_ASSET_RELAY:-}" \
    FIREWALL_INBOUND_PORT="${FIREWALL_INBOUND_PORT:-}"
if ! write_allowlist || ! "$LIB/firewall.sh" init; then
    echo "Factory container: the firewall did not start, so the command was not run." >&2
    exit 125
fi

[[ -z "$FIREWALL_ASSET_RELAY" ]] || export ASSET_RELAY_URL="http://$FIREWALL_ASSET_RELAY"
unset FIREWALL_HOSTS FIREWALL_RELAY FIREWALL_ASSET_RELAY FIREWALL_INBOUND_PORT

# Keep the allowed addresses current (CDN addresses change); additions only.
while true; do
    sleep 10 >/dev/null 2>&1
    "$LIB/firewall.sh" refresh || echo "firewall: refresh failed" >&2
done &
refresh=$!
trap 'kill "$refresh" 2>/dev/null' EXIT

HOME=/home/dev USER=dev LOGNAME=dev \
    setpriv --reuid="$(id -u dev)" --regid="$(id -g dev)" --clear-groups \
    --inh-caps=-all "$@"
