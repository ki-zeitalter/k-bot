#!/usr/bin/env bash
# Tests for the Agent Dev Container hooks and firewall, run as processes exactly as git,
# Claude Code and the entrypoint run them. No container, network or root needed: the
# firewall's system commands (ip, nft, getent, curl) are replaced by mocks.
#
#   scripts/tests/agent-container.test.sh
set -uo pipefail

ROOT=$(cd -- "$(dirname -- "$0")/../.." && pwd -P)
PUSH_GUARD=$ROOT/scripts/protected-branch-push-guard.sh
WARNING_HOOK=$ROOT/scripts/agent-container-warning.sh
ZERO=0000000000000000000000000000000000000000
SHA=aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa

failures=0
ok() { printf '  \033[32mok\033[0m   %s\n' "$1"; }
not_ok() { printf '  \033[31mFAIL\033[0m %s\n' "$1"; [[ -z "${2:-}" ]] || printf '       %s\n' "$2"; failures=$((failures + 1)); }
expect() { local name=$1; shift; if "$@"; then ok "$name"; else not_ok "$name"; fi; }

ref_line() { printf 'refs/heads/feature %s %s %s\n' "${2:-$SHA}" "$1" "$ZERO"; }

run_hook() { # run_hook <script> <in_container 0|1> <stdin>
    local env_args=(-u AGENT_DEV_CONTAINER)
    [[ "$2" == 1 ]] && env_args=(AGENT_DEV_CONTAINER=1)
    OUT=$(printf '%s' "$3" | env "${env_args[@]}" sh "$1" 2>"$TMP/stderr")
    STATUS=$?
    ERR=$(cat "$TMP/stderr")
}

TMP=$(mktemp -d)
trap 'rm -rf "$TMP"' EXIT

echo "Protected branch push guard"
for pushed in "$(ref_line refs/heads/main)" \
    "$(ref_line refs/heads/feature/x)"$'\n'"$(ref_line refs/heads/main)" \
    "$(ref_line refs/heads/main "$ZERO")"; do
    run_hook "$PUSH_GUARD" 1 "$pushed"$'\n'
    expect "blocks in the container: $(awk '{print $3}' <<< "$pushed" | paste -sd, -)" \
        test "$STATUS" -eq 1 -a -n "$(grep -F '[ProtectedBranchPushGuard] Blocked' <<< "$ERR")"
done
run_hook "$PUSH_GUARD" 1 "$(ref_line refs/heads/feature/x)"$'\n'
expect "allows feature branches in the container" test "$STATUS" -eq 0
run_hook "$PUSH_GUARD" 1 "$(ref_line refs/heads/maintenance)"$'\n'
expect "allows branches that only start with a protected name" test "$STATUS" -eq 0
explains_bypass() { [[ "$STATUS" -eq 0 && "$ERR" == *'"Bypassed rule violations"'* ]]; }
run_hook "$PUSH_GUARD" 1 "$(ref_line refs/heads/feature/x)"$'\n'
expect "explains GitHub's bypass message for a feature branch" explains_bypass
for quiet in refs/heads/factory/1 refs/tags/v1; do
    run_hook "$PUSH_GUARD" 1 "$(ref_line "$quiet")"$'\n'
    expect "says nothing about it for $quiet" test "$STATUS" -eq 0 -a -z "$ERR"
done
run_hook "$PUSH_GUARD" 1 "$(ref_line refs/heads/feature/x)"$'\n'"$(ref_line refs/heads/main)"$'\n'
expect "only blocks when main is pushed along" test "$STATUS" -eq 1 -a -z "$(grep -F 'Bypassed' <<< "$ERR")"
run_hook "$PUSH_GUARD" 0 "$(ref_line refs/heads/main)"$'\n'
expect "allows everything on the host" test "$STATUS" -eq 0

echo "SessionStart warning hook"
run_hook "$WARNING_HOOK" 0 '{}'
expect "warns on the host" test "$STATUS" -eq 0 -a -n "$(grep -F 'OUTSIDE the Agent Dev Container' <<< "$OUT")"
if command -v node >/dev/null; then
    expect "prints valid hook JSON" node -e '
        const o = JSON.parse(process.argv[1]);
        if (o.hookSpecificOutput.hookEventName !== "SessionStart" || !o.systemMessage) process.exit(1);
    ' "$OUT"
elif command -v jq >/dev/null; then
    expect "prints valid hook JSON" jq -e '.hookSpecificOutput.hookEventName == "SessionStart"' <<< "$OUT" >/dev/null
fi
run_hook "$WARNING_HOOK" 1 '{}'
expect "is silent in the container" test "$STATUS" -eq 0 -a -z "$OUT"

echo "Firewall"
LIB=$TMP/lib BIN=$TMP/bin
mkdir -p "$LIB" "$BIN"
cp "$ROOT/.devcontainer/firewall.sh" "$ROOT/.devcontainer/firewall-allowlist.txt" "$LIB/"
printf 'nameserver 10.89.0.1\nnameserver fe80::1\n' > "$TMP/resolv.conf"
mock() { printf '#!/usr/bin/env bash\n%s\n' "$2" > "$BIN/$1"; chmod +x "$BIN/$1"; }
mock ip 'echo "default via 10.89.0.1 dev eth0"'
mock nft 'printf "nft %s\n" "$*" >> "$FW_LOG"
if [[ "${1:-}" == "-f" ]]; then cat > "$FW_RULES"; fi'
mock getent 'printf "resolve %s\n" "$2" >> "$FW_LOG"
if [[ "${FAIL_RESOLVE_HOST:-}" == "$2" ]]; then exit 2; fi
echo "203.0.113.1 STREAM $2"'
mock curl 'for last; do :; done
printf "curl %s\n" "$last" >> "$FW_LOG"
[[ "$last" != "https://example.com" || "${EXAMPLE_REACHABLE:-}" == 1 ]] || exit 7
[[ "$last" == "https://example.com" || " ${UNREACHABLE:-} " != *" ${last#https://} "* ]] || exit 7'

run_firewall() { # run_firewall <command> [VAR=value ...]
    local cmd=$1; shift
    : > "$TMP/fw.log"; : > "$TMP/fw.rules"
    OUT=$(env PATH="$BIN:$PATH" FW_LOG="$TMP/fw.log" FW_RULES="$TMP/fw.rules" \
        FIREWALL_RESOLV_CONF="$TMP/resolv.conf" "$@" bash "$LIB/firewall.sh" "$cmd" 2>"$TMP/stderr")
    STATUS=$?
    ERR=$(cat "$TMP/stderr")
}
has() { grep -qF -- "$1" "$2"; }

run_firewall init
expect "init succeeds when the policy behaves" test "$STATUS" -eq 0
expect "init reports the active firewall" has "firewall: active" <(echo "$OUT")
expect "output policy is drop" has 'type filter hook output priority 0; policy drop;' "$TMP/fw.rules"
expect "input policy is drop" has 'type filter hook input priority 0; policy drop;' "$TMP/fw.rules"
expect "only IPv4 resolvers are allowed for DNS" has 'ip daddr { 10.89.0.1 } udp dport 53 accept' "$TMP/fw.rules"
expect "the gateway is rejected" has 'ip daddr 10.89.0.1 reject' "$TMP/fw.rules"
expect "allowlisted addresses get TCP 443 only" has 'ip daddr @allowed_v4 tcp dport 443 accept' "$TMP/fw.rules"
expect "the Vite dev server port is open inbound" has 'tcp dport 5173 accept' "$TMP/fw.rules"
for host in api.anthropic.com github.com registry.npmjs.org; do
    expect "resolves allowlisted $host" has "resolve $host" "$TMP/fw.log"
done
expect "adds resolved addresses to the set" has 'nft add element inet agent_egress allowed_v4 { 203.0.113.1 }' "$TMP/fw.log"

run_firewall init FAIL_RESOLVE_HOST=github.com
expect "init fails closed when a host does not resolve" test "$STATUS" -ne 0 -a -n "$(grep -F 'cannot resolve IPv4 addresses for github.com' <<< "$ERR")"
run_firewall init EXAMPLE_REACHABLE=1
expect "init fails closed when example.com is reachable" test "$STATUS" -ne 0 -a -n "$(grep -F 'example.com is reachable' <<< "$ERR")"
run_firewall init UNREACHABLE=api.anthropic.com
expect "init does not depend on Claude's API" test "$STATUS" -eq 0
ALL_HOSTS="api.anthropic.com claude.ai platform.claude.com console.anthropic.com github.com api.github.com codeload.github.com registry.npmjs.org fal.ai api.fal.ai queue.fal.run v3.fal.media v3b.fal.media"
run_firewall init "UNREACHABLE=$ALL_HOSTS"
expect "init fails closed when no allowlisted host is reachable" test "$STATUS" -ne 0 -a -n "$(grep -F 'no allowlisted host is reachable' <<< "$ERR")"
run_firewall init
expect "the Agent Dev Container reaches exactly its hosts" \
    test "$(sed -n 's/^resolve //p' "$TMP/fw.log" | sort)" = "$(tr ' ' '\n' <<< "$ALL_HOSTS" | sort)"
cp "$LIB/firewall-allowlist.txt" "$TMP/allowlist"
: > "$LIB/firewall-allowlist.txt"
run_firewall init
expect "init fails closed when the allowlist is empty" test "$STATUS" -ne 0 -a -n "$(grep -F 'no allowlisted host resolved' <<< "$ERR")"
cp "$TMP/allowlist" "$LIB/firewall-allowlist.txt"
run_firewall refresh
expect "refresh re-adds addresses without replacing the ruleset" \
    test "$STATUS" -eq 0 -a ! -s "$TMP/fw.rules" -a -n "$(grep -F 'nft add element' "$TMP/fw.log")"
# The factory's containers (.devcontainer/factory/entrypoint.sh) set these variables.
expect "without a relay, no rule but that of the allowlist opens a connection" \
    test "$(run_firewall init; grep -cE '^ *ip daddr .*tcp dport .*accept' "$TMP/fw.rules")" -eq 2
run_firewall init FIREWALL_RELAY=172.17.0.2:8080
expect "a relay is reachable at exactly its address and port" \
    test "$STATUS" -eq 0 -a "$(grep -F 172.17.0.2 "$TMP/fw.rules" | xargs)" = "ip daddr 172.17.0.2 tcp dport 8080 accept"
expect "the gateway stays rejected before the relay is allowed" \
    test "$(grep -nF 'ip daddr 10.89.0.1 reject' "$TMP/fw.rules" | cut -d: -f1)" -lt "$(grep -nF 172.17.0.2 "$TMP/fw.rules" | cut -d: -f1)"
for bad in 172.17.0.2 172.17.0.0/16:8080 relay:8080 '172.17.0.2:8080 accept' $'172.17.0.2:80\nx' 172.17.0.2:; do
    for name in FIREWALL_RELAY FIREWALL_ASSET_RELAY; do
        run_firewall init "$name=$bad"
        expect "init fails closed for $name '${bad//$'\n'/ }'" test "$STATUS" -ne 0 -a ! -s "$TMP/fw.rules"
    done
done
run_firewall init FIREWALL_RELAY=172.17.0.2:8080 FIREWALL_ASSET_RELAY=172.17.0.3:8081
expect "the asset relay is reachable beside the other one" \
    test "$STATUS" -eq 0 -a "$(grep -F 172.17.0. "$TMP/fw.rules" | xargs)" = "ip daddr 172.17.0.2 tcp dport 8080 accept ip daddr 172.17.0.3 tcp dport 8081 accept"
run_firewall init FIREWALL_INBOUND_PORT=8080
expect "another inbound port replaces that of the dev server" \
    test "$STATUS" -eq 0 -a "$(grep -E '^ *tcp dport' "$TMP/fw.rules" | xargs)" = "tcp dport 8080 accept"
run_firewall init FIREWALL_INBOUND_PORT=
expect "without an inbound port, nobody can connect" \
    test "$STATUS" -eq 0 -a -z "$(grep -E '^ *tcp dport' "$TMP/fw.rules")"
run_firewall init "FIREWALL_INBOUND_PORT=8080 accept"
expect "init fails closed for an invalid inbound port" test "$STATUS" -ne 0 -a ! -s "$TMP/fw.rules"
run_firewall bogus
expect "rejects unknown commands" test "$STATUS" -eq 64

echo "Playwright browser install (scripts/agent-container browsers)"
# A fake container engine: the container is running and ready, `exec ... node -p` prints
# $FAKE_PW_VERSION, `run` is logged instead of started.
mock fake-engine 'printf "%s\n" "$*" >> "$ENGINE_LOG"
case "$1" in
    inspect) echo true ;;
    exec) case "$*" in *node\ -p*) [[ -n "${FAKE_PW_VERSION:-}" ]] && echo "$FAKE_PW_VERSION" || exit 1 ;; esac ;;
esac'
run_browsers() { # run_browsers [VAR=value ...]
    : > "$TMP/engine.log"
    OUT=$(cd "$ROOT" && env PATH="$BIN:$PATH" AGENT_ENGINE=fake-engine ENGINE_LOG="$TMP/engine.log" "$@" \
        bash "$ROOT/scripts/agent-container" browsers 2>"$TMP/stderr" </dev/null)
    STATUS=$?
    ERR=$(cat "$TMP/stderr")
}
run_browsers FAKE_PW_VERSION=1.66.1
expect "installs the project's version in a one-off container" \
    has "--entrypoint npx --volume k-bot-agent_playwright-browsers:/home/dev/.cache/ms-playwright localhost/k-bot-agent-dev:latest --yes playwright@1.66.1 install chromium" "$TMP/engine.log"
expect "the one-off container mounts nothing but the browsers volume" \
    test "$(grep '^run ' "$TMP/engine.log" | grep -o -- '--volume' | wc -l | tr -d ' ')" -eq 1
for bad in '1.66.1 --force' 'latest' '1.66.1; touch /tmp/x' 'evil-pkg@1.0.0'; do
    run_browsers "FAKE_PW_VERSION=$bad"
    expect "refuses version '$bad'" test "$STATUS" -ne 0 -a -z "$(grep '^run ' "$TMP/engine.log")"
done
run_browsers
expect "skips when Playwright is not installed" test "$STATUS" -eq 0 -a -z "$(grep '^run ' "$TMP/engine.log")"

echo "Push guard install (scripts/agent-container setup)"
# A throwaway repository without package.json; the fake engine runs `exec ... bash` right here.
SETUP_REPO=$TMP/setup-repo HOOK=$TMP/setup-repo/.git/hooks/pre-push
git init -q "$SETUP_REPO"
mkdir -p "$SETUP_REPO/scripts" "$SETUP_REPO/.git/hooks"
cp "$ROOT/scripts/agent-container" "$SETUP_REPO/scripts/"
mock fake-setup-engine 'case "$1" in
    inspect) echo true ;;
    exec)
        while [[ $# -gt 0 && "$1" != bash && "$1" != node ]]; do shift; done
        case "${1:-}" in bash) exec "$@" ;; node) exit 1 ;; esac ;;
esac'
mock repowise ':'
mock claude ':'
run_setup() {
    OUT=$(cd "$SETUP_REPO" && env PATH="$BIN:$PATH" AGENT_ENGINE=fake-setup-engine \
        bash scripts/agent-container setup 2>"$TMP/stderr" </dev/null)
    STATUS=$?
    ERR=$(cat "$TMP/stderr")
}
run_setup
expect "installs the hook" test "$STATUS" -eq 0 -a -x "$HOOK" -a -n "$(grep -F protected-branch-push-guard.sh "$HOOK")"
cp "$HOOK" "$TMP/current-hook"
sed 's/^# Agent Dev Container:.*/# Agent Dev Container: older wording./' "$TMP/current-hook" > "$HOOK"
run_setup
expect "updates its own hook from an earlier version" test "$STATUS" -eq 0 -a -z "$ERR" -a "$(cat "$HOOK")" = "$(cat "$TMP/current-hook")"
printf '#!/bin/sh\nexit 0\n' > "$HOOK"
run_setup
expect "keeps a hook that is not ours and warns" \
    test "$STATUS" -eq 0 -a "$(cat "$HOOK")" = $'#!/bin/sh\nexit 0' -a -n "$(grep -F 'is not ours' <<< "$ERR")"

echo "fal.ai key and limits (scripts/agent-container fal-login, fal-limit)"
# The fake engine runs `exec ... bash` right here, with a home directory that stands in
# for the container's. Like a real client, it takes all input that `exec -i` is given. It logs the arguments of every process that the script starts through it.
FAL_HOME=$TMP/fal-home FAL_DIR=$TMP/fal-home/.config/fal FAL_KEY_SAMPLE=1234-abcd:s3cr3t
mock fake-fal-engine 'printf "%s\n" "$*" >> "$ENGINE_LOG"
case "$1" in
    inspect) echo true ;;
    exec)
        [[ "$2" == -i ]] && input=1
        while [[ $# -gt 0 && "$1" != bash ]]; do shift; done
        [[ $# -eq 0 ]] || HOME=$FAL_HOME "$@"
        status=$?
        [[ -z "${input:-}" ]] || cat > /dev/null
        exit $status ;;
esac'
run_fal() { # run_fal <stdin> <args...>
    local input=$1; shift
    : > "$TMP/engine.log"
    OUT=$(cd "$ROOT" && printf '%s' "$input" | env PATH="$BIN:$PATH" AGENT_ENGINE=fake-fal-engine \
        ENGINE_LOG="$TMP/engine.log" FAL_HOME="$FAL_HOME" bash "$ROOT/scripts/agent-container" "$@" 2>"$TMP/stderr")
    STATUS=$?
    ERR=$(cat "$TMP/stderr")
}
limits_are() { [[ "$(jq -cS . "$FAL_DIR/limits.json")" == "$1" ]]; }
refused_and_unchanged() {
    [[ "$STATUS" -ne 0 && "$(cat "$FAL_DIR/key")" == "$FAL_KEY_SAMPLE" ]] && limits_are '{"branches":{},"default":5}'
}
key_is_secret() { ! has s3cr3t <(printf '%s\n' "$OUT" "$ERR") && ! has s3cr3t "$TMP/engine.log"; }

run_fal "5"$'\n'"$FAL_KEY_SAMPLE"$'\n' fal-login
expect "fal-login says to run up when the container has no volume for the key yet" \
    test "$STATUS" -ne 0 -a ! -e "$FAL_DIR" -a -n "$(grep -F 'scripts/agent-container up' <<< "$ERR")"
mkdir -p "$FAL_DIR"
run_fal "5"$'\n'"$FAL_KEY_SAMPLE"$'\n' fal-login
expect "fal-login stores the key" test "$STATUS" -eq 0 -a "$(cat "$FAL_DIR/key" 2>/dev/null)" = "$FAL_KEY_SAMPLE"
expect "fal-login stores the default limit" limits_are '{"branches":{},"default":5}'
expect "only the developer user can read the key" test "$(ls -l "$FAL_DIR/key" 2>/dev/null | cut -c1-10)" = "-rw-------"
expect "fal-login shows the key neither in its output nor in arguments" key_is_secret
for bad in '' 'two words'; do
    run_fal "7"$'\n'"$bad"$'\n' fal-login
    expect "fal-login refuses the key '$bad' and keeps what is stored" \
        refused_and_unchanged
done
run_fal "lots"$'\n'"other:key"$'\n' fal-login
expect "fal-login refuses a limit that is not an amount and keeps what is stored" \
    refused_and_unchanged

run_fal '' fal-limit feature/crate 12.25
expect "fal-limit sets the limit of one branch" test "$STATUS" -eq 0
expect "fal-limit keeps the default limit" limits_are '{"branches":{"feature/crate":12.25},"default":5}'
run_fal '' fal-limit feature/crate 20
run_fal '' fal-limit other 0
expect "fal-limit replaces the limit of a branch and keeps those of others" \
    limits_are '{"branches":{"feature/crate":20,"other":0},"default":5}'
for bad in '' lots -5 +5 5,50 '5 USD' '$5' 1e3 0x10 .5 5. 1.234 007 $'5\n6' '5}'; do
    run_fal '' fal-limit feature/crate "$bad"
    expect "fal-limit refuses the amount '${bad//$'\n'/ }'" test "$STATUS" -ne 0 -a -n "$(grep -F 'is not an amount' <<< "$ERR")"
done
for bad in '' 'two words' 'a..b'; do
    run_fal '' fal-limit "$bad" 5
    expect "fal-limit refuses the branch name '$bad'" test "$STATUS" -ne 0 -a -n "$(grep -F 'is not a branch name' <<< "$ERR")"
done
run_fal '' fal-limit feature/crate
expect "fal-limit without an amount shows how to use it" test "$STATUS" -eq 64
expect "refused limits change nothing" limits_are '{"branches":{"feature/crate":20,"other":0},"default":5}'
run_fal "8"$'\n'"5678-ef:n3w"$'\n' fal-login
expect "a new fal-login replaces key and default limit" \
    test "$STATUS" -eq 0 -a "$(cat "$FAL_DIR/key")" = 5678-ef:n3w
expect "a new fal-login keeps the limits of branches" limits_are '{"branches":{"feature/crate":20,"other":0},"default":8}'
: > "$FAL_DIR/limits.json"
run_fal '' fal-limit feature/crate 5
expect "fal-limit replaces an empty file" limits_are '{"branches":{"feature/crate":5}}'
rm -rf "$FAL_HOME"
run_fal '' fal-limit feature/crate 5
expect "fal-limit says to run up when the container has no volume for the key yet" \
    test "$STATUS" -ne 0 -a ! -e "$FAL_DIR" -a -n "$(grep -F 'scripts/agent-container up' <<< "$ERR")"
expect "key and limits lie in a named volume" \
    has '- fal-config:/home/dev/.config/fal' "$ROOT/.devcontainer/compose.yaml"
run_fal '' down
expect "down removes no volumes" test "$STATUS" -eq 0 -a -n "$(grep -E '^compose .* down$' "$TMP/engine.log")"

echo
if [[ $failures -eq 0 ]]; then echo "All tests passed."; else echo "$failures test(s) failed."; fi
exit $((failures > 0))
