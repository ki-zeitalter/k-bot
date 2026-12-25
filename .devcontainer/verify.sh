#!/usr/bin/env bash
# Checks the isolation of the Agent Dev Container (ADR 0001). Runs inside it as `dev`,
# via `scripts/agent-container verify`. Exit code 0 only if every check passes.
set -uo pipefail

failures=0
skips=0
pass() { printf '  \033[32mPASS\033[0m %s\n' "$1"; }
fail() { printf '  \033[31mFAIL\033[0m %s\n' "$1"; failures=$((failures + 1)); }
skip() { printf '  \033[33mSKIP\033[0m %s\n' "$1"; skips=$((skips + 1)); }
check() { local name=$1; shift; if "$@" >/dev/null 2>&1; then pass "$name"; else fail "$name"; fi; }
refuse() { local name=$1; shift; if "$@" >/dev/null 2>&1; then fail "$name"; else pass "$name"; fi; }
tcp_open() { timeout 3 bash -c 'exec 3<>"/dev/tcp/$1/$2"' _ "$1" "$2"; }
refuse_https_ipv4() {
    local name=$1 host=$2 addresses addr
    if ! addresses=$(getent ahostsv4 "$host" | awk '{print $1}' | sort -u) || [[ -z "$addresses" ]]; then
        fail "$name (IPv4 DNS lookup failed; connectivity unknown)"
        return
    fi
    while IFS= read -r addr; do
        if [[ ! "$addr" =~ ^([0-9]{1,3}\.){3}[0-9]{1,3}$ ]]; then
            fail "$name (invalid IPv4 DNS result)"
            return
        fi
        if tcp_open "$addr" 443 >/dev/null 2>&1; then
            fail "$name (IPv4 TCP connection succeeded)"
            return
        fi
    done <<< "$addresses"
    pass "$name"
}

WS=${AGENT_WORKSPACE:?}

echo "Host files"
only_repo_visible() {
    # Every ancestor of the repository contains nothing but the next path component.
    # The one exception is the image's own home directory: the workspace is mounted at
    # its host path, so a WSL2 clone under /home/<user>/ shares /home with /home/dev.
    local dir=$WS
    while [[ "$dir" != / ]]; do
        local parent entry
        parent=$(dirname "$dir")
        [[ "$parent" == / ]] && break
        while IFS= read -r entry; do
            [[ "$entry" == "$(basename "$dir")" || "$parent/$entry" == "$HOME" ]] && continue
            return 1
        done < <(ls -A "$parent")
        dir=$parent
    done
}
check "only the repository is visible from the host home directory" only_repo_visible
refuse "no SSH keys in the container" test -e "$HOME/.ssh"
refuse "no container engine socket" bash -c 'test -e /var/run/docker.sock || test -e /run/docker.sock || test -e /run/podman/podman.sock'

echo "Privileges"
refuse "no sudo" command -v sudo
refuse "developer user cannot change the firewall" nft list ruleset
check "bypass permissions mode is disabled" \
    jq -e '.permissions.disableBypassPermissionsMode == "disable"' /etc/claude-code/managed-settings.json

echo "Network"
echo "  NOTE IPv4 negative checks test direct TCP port 443 to currently resolved addresses;"
echo "       hosts that share an IP with an allowlisted host may still be reachable"
refuse_https_ipv4 "example.com is blocked" example.com
check "api.anthropic.com is reachable" curl -s --max-time 10 -o /dev/null https://api.anthropic.com
check "github.com is reachable" curl -s --max-time 10 -o /dev/null https://github.com
check "npm registry is reachable" curl -s --max-time 10 -o /dev/null https://registry.npmjs.org/three
refuse_https_ipv4 "storage.googleapis.com is blocked (Playwright browsers come via scripts/agent-container browsers)" storage.googleapis.com
refuse "IPv6 HTTPS probe did not connect (not proof of egress filtering)" \
    curl -6 -s --max-time 5 -o /dev/null https://api.anthropic.com
gateway=$(ip -4 route show default | awk '{print $3; exit}')
if [[ -n "$gateway" ]]; then
    refuse "gateway (host side, $gateway) port 22 is blocked" tcp_open "$gateway" 22
else
    fail "gateway port 22 (no IPv4 default gateway; connectivity unknown)"
fi
host_alias_found=0
for name in host.containers.internal host.docker.internal; do
    addr=$(getent ahostsv4 "$name" | awk '{print $1; exit}')
    if [[ -n "$addr" ]]; then
        host_alias_found=1
        refuse "host ($name, $addr) port 22 is blocked" tcp_open "$addr" 22
    fi
done
if [[ $host_alias_found -eq 0 ]]; then
    skip "host alias port 22 (neither container host alias resolved)"
fi
refuse "host LAN sample 192.168.1.1:80 is blocked" tcp_open 192.168.1.1 80

echo "Toolchain"
check "node runs" node --version
check "npm runs" npm --version
check "claude runs" claude --version
check "node_modules is writable (Linux dependency volume)" test -w "$WS/node_modules"
check "repowise runs" repowise --version

echo "Playwright"
webgl_renders() {
    NODE_PATH="$WS/node_modules" timeout 60 node -e '
        const { chromium } = require("playwright-core");
        (async () => {
            const browser = await chromium.launch();
            const page = await browser.newPage();
            const ok = await page.evaluate(() => !!document.createElement("canvas").getContext("webgl2"));
            await browser.close();
            process.exit(ok ? 0 : 1);
        })().catch(() => process.exit(1));
    '
}
if [[ -d "$WS/node_modules/playwright-core" ]]; then
    check "headless Chromium starts and renders WebGL2 (missing browsers: scripts/agent-container browsers)" webgl_renders
else
    skip "Playwright is not installed in the project"
fi

echo "GitHub"
if gh auth status --hostname github.com >/dev/null 2>&1; then
    check "gh can read issues" gh issue list --limit 1
    check "git can reach the remote" git ls-remote --heads origin main
else
    skip "gh is not logged in (scripts/agent-container gh-login)"
fi

echo
if [[ $failures -eq 0 ]]; then
    if [[ $skips -eq 0 ]]; then
        echo "All checks passed."
    else
        echo "All performed checks passed ($skips skipped)."
    fi
else
    echo "$failures check(s) failed."
fi
exit $((failures > 0))
