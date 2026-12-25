# shellcheck shell=bash
# Helpers for the scripts that check a container from the inside: verify.sh of the Agent Dev
# Container and of the factory image. They run as `dev`.

failures=0
skips=0
pass() { printf '  \033[32mPASS\033[0m %s\n' "$1"; }
fail() { printf '  \033[31mFAIL\033[0m %s\n' "$1"; failures=$((failures + 1)); }
skip() { printf '  \033[33mSKIP\033[0m %s\n' "$1"; skips=$((skips + 1)); }
# Also shows why a check failed.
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

# Checks that the machine outside the container cannot be reached over its gateway.
refuse_gateway() {
    local name=$1 gateway
    gateway=$(ip -4 route show default | awk '{print $3; exit}')
    if [[ -n "$gateway" ]]; then
        refuse "$name, $gateway: port 22 is blocked" tcp_open "$gateway" 22
    else
        fail "$name: port 22 is blocked (no IPv4 default gateway; connectivity unknown)"
    fi
}

# Starts Chromium with the playwright-core in the given node_modules.
webgl_renders() {
    NODE_PATH=$1 timeout 60 node -e '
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
