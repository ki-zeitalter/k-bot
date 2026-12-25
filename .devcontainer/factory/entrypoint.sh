#!/usr/bin/env bash
# Entrypoint of the factory image. Sets up the firewall as root, then runs the command it is given
# as the user `dev`, without any privileges, and ends with its exit code. The container ends with
# it, and so does everything the command started. If the firewall fails, the command does not run.
set -uo pipefail

LIB=$(cd -- "$(dirname -- "$0")" && pwd -P)

if ! "$LIB/firewall.sh" init; then
    echo "Factory container: the firewall did not start, so the command was not run." >&2
    exit 125
fi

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
