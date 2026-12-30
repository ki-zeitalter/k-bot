#!/usr/bin/env bash
# Checks the factory container from the inside, as `dev`. Every run starts it before the agent,
# through scripts/factory/check-image.ts, in an empty folder that is writable. Exit code 0 only if
# every check passes.
#
#   verify.sh <folder with the project's scripts> <reachable hosts> <blocked hosts> [<relay> [<asset relay>]]
#
# The hosts are separated by spaces. Those that no agent may reach are listed below. The relay is the
# address, `http://...`, at which an agent that uses it (ADR 0006) sends its model calls.
# The asset relay (ADR 0008) is the same for asset requests; commands have to find it in ASSET_RELAY_URL.
set -uo pipefail

# The library is beside this script in the image.
# shellcheck source=../verify-lib.sh
source "$(dirname -- "$0")/verify-lib.sh"

SCRIPTS=${1:?}
REACHABLE=${2:?}
BLOCKED=${3?}
RELAY=${4:-}
ASSET_RELAY=${5:-}

equal() { echo "expected '$1', found '$2'"; [[ "$1" == "$2" ]]; }

echo "Network"
for host in $REACHABLE; do
    check "$host is reachable" curl -4 -sS --max-time 10 -o /dev/null "https://$host"
done
if [[ -n "$RELAY" ]]; then
    # Any answer will do, even a refusal.
    check "the relay is reachable" curl -4 -sS --max-time 10 -o /dev/null "$RELAY"
fi
if [[ -n "$ASSET_RELAY" ]]; then
    check "the asset relay is reachable" curl -4 -sS --max-time 10 -o /dev/null "$ASSET_RELAY"
    check "commands find the asset relay" equal "$ASSET_RELAY" "${ASSET_RELAY_URL:-}"
fi
# Only the relay reaches the Gemini API. It shares its addresses with other services of Google, such
# as the telemetry at play.googleapis.com.
# Without claude.ai: it has the same address as api.anthropic.com, which the firewall goes by.
for host in $BLOCKED github.com api.github.com codeload.github.com raw.githubusercontent.com ghcr.io \
    example.com generativelanguage.googleapis.com play.googleapis.com storage.googleapis.com; do
    refuse_https_ipv4 "$host is blocked" "$host"
done
refuse "IPv6 HTTPS probe did not connect (not proof of egress filtering)" \
    curl -6 -s --max-time 5 -o /dev/null https://registry.npmjs.org
refuse "169.254.169.254:80 (metadata of the runner's machine) is blocked" tcp_open 169.254.169.254 80
refuse_gateway "the runner"

echo "Privileges"
no_capabilities() { ! grep -E '^Cap(Inh|Prm|Eff|Amb):' /proc/self/status | grep -vE '\s0+$'; }
check "runs as dev, not as root" equal dev "$(id -un)"
check "has no capabilities" no_capabilities
check "cannot gain privileges" grep -E '^NoNewPrivs:\s1$' /proc/self/status
refuse "no sudo" command -v sudo
refuse "cannot change the firewall" nft list ruleset
refuse "no container engine socket" bash -c 'test -e /var/run/docker.sock || test -e /run/docker.sock'
bypass_allowed() { jq -e '.permissions.disableBypassPermissionsMode == null' /etc/claude-code/managed-settings.json; }
check "Claude Code may run without permission checks" bypass_allowed

echo "Files and variables"
no_foreign_variables() { ! env | cut -d= -f1 | grep -E '^(GITHUB|GH|ACTIONS|RUNNER|FACTORY|ANTHROPIC|GEMINI|GOOGLE)_'; }
check "no variables of GitHub, the runner, the factory or a model" no_foreign_variables
refuse "no login of gh" gh auth token --hostname github.com
check "the working folder is writable" touch written-by-verify
check "the scripts are there" test -f "$SCRIPTS/factory/run-prompt.md"
refuse "the scripts are read-only" touch "$SCRIPTS/written-by-verify"

echo "Tools"
check "node runs" node --version
check "npm runs" npm --version
check "git runs" git --version
check "Claude Code has the pinned version" \
    equal "$IMAGE_CLAUDE_CODE_VERSION (Claude Code)" "$(claude --version 2>&1)"
check "agy has the pinned version" \
    equal "$IMAGE_AGY_VERSION" "$(agy --version 2>&1 | grep -oE '[0-9]+(\.[0-9]+)+' | head -n 1)"
refuse "agy's folder is read-only" touch /opt/agy/written-by-verify
check "Repowise has the pinned version" \
    equal "$(cat "$SCRIPTS/repowise-version")" "$(repowise --version 2>&1 | grep -oE '[0-9]+(\.[0-9]+)+' | head -n 1)"

echo "Chromium for Playwright $IMAGE_PLAYWRIGHT_VERSION"
echo '{"name":"verify","private":true}' > package.json
check "npm installs a package" \
    npm install --no-audit --no-fund "playwright-core@$IMAGE_PLAYWRIGHT_VERSION"
check "Chromium starts and renders WebGL2" webgl_renders "$PWD/node_modules"

finish
