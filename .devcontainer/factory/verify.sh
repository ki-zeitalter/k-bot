#!/usr/bin/env bash
# Checks the factory container from the inside, as `dev`. Every run starts it before the agent,
# through scripts/factory/check-image.ts, in an empty folder that is writable. Exit code 0 only if
# every check passes.
#
#   verify.sh <folder with the project's scripts>
set -uo pipefail

# The library is beside this script in the image.
# shellcheck source=../verify-lib.sh
source "$(dirname -- "$0")/verify-lib.sh"

SCRIPTS=${1:?}

# As in the library, but shows why a check failed: nobody can log in to the runner to find out.
check() {
    local name=$1 output
    shift
    if output=$("$@" 2>&1); then
        pass "$name"
    else
        fail "$name"
        tail -n 20 <<< "$output" | sed 's/^/         /'
    fi
}
equal() { echo "expected '$1', found '$2'"; [[ "$1" == "$2" ]]; }

echo "Network"
check "api.anthropic.com is reachable" curl -4 -sS --max-time 10 -o /dev/null https://api.anthropic.com
check "registry.npmjs.org is reachable" curl -4 -sS --max-time 10 -o /dev/null https://registry.npmjs.org/three
# Without claude.ai: it has the same address as api.anthropic.com, which the firewall goes by.
for host in github.com api.github.com codeload.github.com raw.githubusercontent.com ghcr.io \
    example.com storage.googleapis.com; do
    refuse_https_ipv4 "$host is blocked" "$host"
done
refuse "IPv6 HTTPS probe did not connect (not proof of egress filtering)" \
    curl -6 -s --max-time 5 -o /dev/null https://api.anthropic.com
refuse "169.254.169.254:80 (metadata of the runner's machine) is blocked" tcp_open 169.254.169.254 80
gateway=$(ip -4 route show default | awk '{print $3; exit}')
if [[ -n "$gateway" ]]; then
    refuse "the runner ($gateway) port 22 is blocked" tcp_open "$gateway" 22
else
    fail "the runner is blocked (no IPv4 default gateway; connectivity unknown)"
fi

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
no_foreign_variables() { ! env | cut -d= -f1 | grep -E '^(GITHUB|GH|ACTIONS|RUNNER|FACTORY|ANTHROPIC)_'; }
check "no variables of GitHub, the runner or the factory" no_foreign_variables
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
check "Repowise has the pinned version" \
    equal "$(cat "$SCRIPTS/repowise-version")" "$(repowise --version 2>&1 | grep -oE '[0-9]+(\.[0-9]+)+' | head -n 1)"

echo "Chromium for Playwright $IMAGE_PLAYWRIGHT_VERSION"
webgl_renders() {
    timeout 60 node -e '
        const { chromium } = require("playwright-core");
        (async () => {
            const browser = await chromium.launch();
            const page = await browser.newPage();
            const ok = await page.evaluate(() => !!document.createElement("canvas").getContext("webgl2"));
            await browser.close();
            if (!ok) throw new Error("No WebGL2");
        })().catch((error) => { console.error(error); process.exit(1); });
    '
}
echo '{"name":"verify","private":true}' > package.json
check "npm installs a package" \
    npm install --no-audit --no-fund "playwright-core@$IMAGE_PLAYWRIGHT_VERSION"
check "Chromium starts and renders WebGL2" webgl_renders

finish
