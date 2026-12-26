#!/usr/bin/env bash
# Default-deny egress firewall of the Agent Dev Container (ADR 0001). Runs as root.
#
#   firewall.sh init     install the ruleset (fails closed: any error stops the container)
#   firewall.sh refresh  re-resolve the allowlisted hosts and add new addresses
#
# Allowed outbound: loopback, DNS to the container's resolvers and TCP 443 to the allowlisted
# hosts. The gateway (the way to the host) and everything else, including all IPv6, is rejected.
# Allowed inbound: replies, and the Vite dev server port published to the host's loopback.
# Uses only our own nftables table, so the engine's DNS rules (Docker's 127.0.0.11) stay
# untouched. Works with Docker and Podman.
set -euo pipefail

LIB=$(cd -- "$(dirname -- "$0")" && pwd -P)
TABLE="inet agent_egress"
ALLOWLIST=$LIB/firewall-allowlist.txt
RESOLV_CONF=${FIREWALL_RESOLV_CONF:-/etc/resolv.conf}
DEV_SERVER_PORT=5173

[[ -r "$ALLOWLIST" ]] || { echo "firewall: cannot read allowlist $ALLOWLIST" >&2; exit 1; }

allowlisted_hosts() {
    sed -e 's/#.*//' -e 's/[[:space:]]//g' -e '/^$/d' "$ALLOWLIST"
}

resolve_ipv4() {
    getent ahostsv4 "$1" | awk '{print $1}' | sort -u
}

add_allowlisted_addresses() {
    local host addr hosts addresses count=0 failed=0
    hosts=$(allowlisted_hosts) || return 1
    while read -r host; do
        [[ -n "$host" ]] || continue
        if ! addresses=$(resolve_ipv4 "$host") || [[ -z "$addresses" ]]; then
            echo "firewall: cannot resolve IPv4 addresses for $host" >&2
            failed=1
            continue
        fi
        while IFS= read -r addr; do
            nft add element $TABLE allowed_v4 "{ $addr }" || return 1
            count=$((count + 1))
        done <<< "$addresses"
    done <<< "$hosts"
    [[ "$failed" -eq 0 ]] || return 1
    echo "$count"
}

# One host is enough, so that the outage of a single service does not stop the container.
any_allowlisted_host_reachable() {
    local host hosts
    hosts=$(allowlisted_hosts) || return 1
    while read -r host; do
        curl -s --max-time 10 -o /dev/null "https://$host" </dev/null && return 0
    done <<< "$hosts"
    return 1
}

init() {
    local resolvers gateway
    resolvers=$(awk '/^nameserver/ && $2 ~ /^[0-9.]+$/ {print $2}' "$RESOLV_CONF" | paste -sd, -)
    gateway=$(ip -4 route show default | awk '{print $3; exit}')
    [[ -n "$resolvers" && -n "$gateway" ]] || {
        echo "firewall: cannot determine resolvers/gateway" >&2
        exit 1
    }

    nft delete table $TABLE 2>/dev/null || true
    nft -f - <<RULES
table $TABLE {
    set allowed_v4 { type ipv4_addr; }
    chain output {
        type filter hook output priority 0; policy drop;
        oif "lo" accept
        ct state established,related accept
        ip daddr { $resolvers } udp dport 53 accept
        ip daddr { $resolvers } tcp dport 53 accept
        ip daddr $gateway reject with icmpx type admin-prohibited
        ip daddr @allowed_v4 tcp dport 443 accept
        reject with icmpx type admin-prohibited
    }
    chain input {
        type filter hook input priority 0; policy drop;
        iif "lo" accept
        ct state established,related accept
        tcp dport $DEV_SERVER_PORT accept
    }
}
RULES
    local count
    count=$(add_allowlisted_addresses)
    [[ "$count" -gt 0 ]] || { echo "firewall: no allowlisted host resolved" >&2; exit 1; }

    # Self-test: fail closed if the policy does not behave as intended.
    if curl -s --max-time 5 -o /dev/null https://example.com; then
        echo "firewall: self-test failed, example.com is reachable" >&2
        exit 1
    fi
    if ! any_allowlisted_host_reachable; then
        echo "firewall: self-test failed, no allowlisted host is reachable" >&2
        exit 1
    fi
    echo "firewall: active (resolvers $resolvers, gateway $gateway blocked, $count allowlisted addresses, inbound tcp/$DEV_SERVER_PORT)"
}

case "${1:-}" in
    init) init ;;
    refresh) add_allowlisted_addresses >/dev/null ;;
    *) echo "usage: $0 init|refresh" >&2; exit 64 ;;
esac
