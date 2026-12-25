# shellcheck shell=bash
# Helpers for the scripts that check a container from the inside: verify.sh of the Agent Dev
# Container and of the factory image. They run as `dev`.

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

# Prints the summary and ends the script. Exit code 0 only if every check passed.
finish() {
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
}
