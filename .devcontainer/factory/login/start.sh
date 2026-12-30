#!/usr/bin/env bash
# Runs a command as the user `agy`, who may have a Google login that the programs it starts must not
# get (ADR 0007). The entrypoint starts this instead of its own steps if LOGIN_HOSTS is set. If
# anything here fails, the command does not run, and the exit code is 125.
#
# - bash, sh and git change to the user `dev` when `agy` starts them; see as-dev.sh.
# - So does every other program that agy looks up by its name; see by-name.sh. Only a program that agy
#   starts by its path keeps the user.
# - agy cannot unpack the Python that it brings along for its workflows and starts by its path. So it
#   has no workflows.
# - Nobody gets out except through two proxies (scripts/factory/login/proxy.ts), and only `agy` may
#   use the first one.
# - agy cannot change the folder with its own configuration, which is empty but for `projects`.
#
#   LOGIN_HOSTS     hosts that `agy` itself may reach, separated by spaces
#   FIREWALL_HOSTS  hosts that the commands may reach
#   FIREWALL_ASSET_RELAY  <IPv4 address>:<port> of the asset relay (ADR 0008), which only the commands
#                   may reach; can be missing. They find its URL in ASSET_RELAY_URL
#   LOGIN_SHARED    the folder in which both work
#   LOGIN_PROXY     the program of the proxy
#   LOGIN_READ_ONLY folders in LOGIN_SHARED that nobody may change, separated by colons; can be missing
set -euo pipefail

LIB=$(cd -- "$(dirname -- "$0")" && pwd -P)
REAL=/usr/local/libexec/login
BY_NAME=/usr/local/libexec/by-name
AGY_PORT=3128 DEV_PORT=3129
AGY_HOME=/home/agy
GEMINI=$AGY_HOME/.gemini
CACHE=$AGY_HOME/.cache/antigravity
LOG=/var/log/login-proxies

ready=
trap '[[ -n "$ready" ]] || { echo "Factory container: the login is not protected, so the command was not run." >&2; exit 125; }' EXIT
stop() { echo "login: $1" >&2; exit 1; }

agy_uid=$(id -u agy) dev_uid=$(id -u dev) dev_gid=$(id -g dev) proxy_uid=$(id -u agy-proxy)
read -ra agy_hosts <<< "$LOGIN_HOSTS"
read -ra dev_hosts <<< "$FIREWALL_HOSTS"
relay=${FIREWALL_ASSET_RELAY:-}
shared=$LOGIN_SHARED proxy=$LOGIN_PROXY
IFS=: read -ra read_only <<< "${LOGIN_READ_ONLY:-}"
unset LOGIN_HOSTS LOGIN_SHARED LOGIN_PROXY LOGIN_READ_ONLY FIREWALL_HOSTS FIREWALL_RELAY FIREWALL_ASSET_RELAY FIREWALL_INBOUND_PORT

variables_for_proxy() {
    echo "HTTPS_PROXY=http://127.0.0.1:$1 https_proxy=http://127.0.0.1:$1 NO_PROXY=localhost,127.0.0.1 no_proxy=localhost,127.0.0.1"
}
read -ra dev_variables <<< "HOME=/home/dev USER=dev LOGNAME=dev PATH=$PATH LANG=C.UTF-8 TERM=dumb PAGER=cat GIT_PAGER=cat PLAYWRIGHT_BROWSERS_PATH=$PLAYWRIGHT_BROWSERS_PATH $(variables_for_proxy "$DEV_PORT")${relay:+ ASSET_RELAY_URL=http://$relay}"
read -ra agy_variables <<< "HOME=$AGY_HOME USER=agy LOGNAME=agy $(variables_for_proxy "$AGY_PORT")"

as_dev() {
    setpriv --reuid="$dev_uid" --regid="$dev_gid" --clear-groups --inh-caps=-all env -i "${dev_variables[@]}" "$@"
}
# The capabilities let agy's shells change to `dev`, and let agy end what they started.
as_agy=(setpriv "--reuid=$agy_uid" "--regid=$dev_gid" --clear-groups
    --inh-caps=-all,+setuid,+setgid,+kill --ambient-caps=-all,+setuid,+setgid,+kill
    env "${agy_variables[@]}")

# ── Network ──────────────────────────────────────────────────────────────
relay_rule() {
    [[ -n "$relay" ]] || return 0
    [[ "$relay" =~ ^([0-9]{1,3}(\.[0-9]{1,3}){3}):([0-9]{1,5})$ ]] || stop "FIREWALL_ASSET_RELAY is not an IPv4 address and a port"
    echo "meta skuid $dev_uid ip daddr ${BASH_REMATCH[1]} tcp dport ${BASH_REMATCH[3]} accept"
}

start_firewall() {
    local resolvers allow_relay
    allow_relay=$(relay_rule)
    resolvers=$(awk '/^nameserver/ && $2 ~ /^[0-9.]+$/ {print $2}' /etc/resolv.conf | paste -sd, -)
    [[ -n "$resolvers" ]] || stop "cannot determine the resolvers"
    nft -f - <<RULES
table inet agent_egress {
    chain output {
        type filter hook output priority 0; policy drop;
        oif "lo" tcp dport $AGY_PORT meta skuid != { 0, $agy_uid } reject
        oif "lo" accept
        ct state established,related accept
        meta skuid $proxy_uid ip daddr { $resolvers } udp dport 53 accept
        meta skuid $proxy_uid ip daddr { $resolvers } tcp dport 53 accept
        meta skuid $proxy_uid tcp dport 443 accept
        $allow_relay
        reject with icmpx type admin-prohibited
    }
    chain input {
        type filter hook input priority 0; policy drop;
        iif "lo" accept
        ct state established,related accept
    }
}
RULES
}

start_proxy() {
    local port=$1 log=$LOG/$1.log arg options=()
    shift
    for arg in "$@"; do
        case "$arg" in --*) options+=("$arg") ;; *) options+=(--host "$arg") ;; esac
    done
    setpriv --reuid="$proxy_uid" --regid="$(id -g agy-proxy)" --clear-groups --inh-caps=-all \
        env -i "PATH=$PATH" node "$proxy" --port "$port" "${options[@]}" > "$log" 2>&1 &
    for _ in $(seq 100); do
        grep -qs 'accepts connections' "$log" && return
        sleep 0.1
    done
    cat "$log" >&2
    stop "the proxy on port $port did not start"
}

# ── Users and files ──────────────────────────────────────────────────────
replace_programs() {
    local name file folder folders variables=${dev_variables[*]}
    mkdir -p "$REAL" "$BY_NAME"
    for name in bash dash git; do cp "/usr/bin/$name" "$REAL/$name"; done
    for file in as-dev by-name; do
        sed -e "s|@AGY_UID@|$agy_uid|; s|@DEV_UID@|$dev_uid|; s|@DEV_GID@|$dev_gid|; s|@VARIABLES@|$variables|" \
            "$LIB/$file.sh" > "$REAL/$file"
    done
    chmod 0755 "$REAL/by-name"
    IFS=: read -ra folders <<< "$PATH"
    for folder in "${folders[@]}"; do
        for file in "$folder"/*; do
            [[ -f "$file" && -x "$file" ]] || continue
            ln -sf "$REAL/by-name" "$BY_NAME/${file##*/}"
        done
    done
    # What agy's side starts on purpose. Everything that is not agy itself has to be named by its path.
    ln -sfn "$(readlink -f "$(command -v agy)")" "$BY_NAME/agy"
    for name in bash dash git; do
        # Renamed into place, because this script itself runs in one of them.
        install -m 0755 "$REAL/as-dev" "/usr/bin/$name.new"
        mv "/usr/bin/$name.new" "/usr/bin/$name"
    done
}

share_folder() {
    # Read-only parts stay as they are. Whether it was enough is checked below.
    chgrp -R "$dev_gid" "$shared" 2>/dev/null || true
    chmod -R g+rwX "$shared" 2>/dev/null || true
}

# Only the login lasts from one container to the next. Anything else could be a setting that the
# agent of an earlier run left behind, and with it a program that agy starts as its own user.
#
# The folder .gemini is a mount, so agy cannot move it away. As it is sticky and belongs to root, agy
# can add to it, but not replace the folder `config`.
clean_home() {
    mountpoint -q "$GEMINI" || stop "$GEMINI is not a mount"
    find "$GEMINI" -mindepth 1 -maxdepth 1 ! \( -type d -name antigravity-cli \) -exec rm -rf {} +
    install -d -o agy -g "$dev_gid" -m 0700 "$AGY_HOME" "$GEMINI/antigravity-cli"
    find "$GEMINI/antigravity-cli" -mindepth 1 -maxdepth 1 \
        ! \( -type f -name 'antigravity-oauth-token*' \) -exec rm -rf {} +
    chown "root:$dev_gid" "$GEMINI"
    chmod 1770 "$GEMINI"
    install -d -o root -g root -m 0755 "$GEMINI/config"
    # agy does not work without it.
    install -d -o agy -g "$dev_gid" -m 0700 "$GEMINI/config/projects"
    # Also sticky, so that agy cannot replace the empty folder by one of its own.
    install -d -o root -g "$dev_gid" -m 1770 "$AGY_HOME/.cache" "$CACHE"
    install -d -o root -g root -m 0755 "$CACHE/python"
}

# ── Checks, in every container ───────────────────────────────────────────
check_login() {
    local secret=$GEMINI/written-by-start
    "${as_agy[@]}" touch "$secret"
    if "${as_agy[@]}" bash -c "ls $secret" >/dev/null 2>&1; then stop "commands can read the files of agy"; fi
    [[ "$("${as_agy[@]}" bash -c 'id -u')" == "$dev_uid" ]] || stop "bash does not run as dev"
    [[ "$("${as_agy[@]}" sh -c 'id -u')" == "$dev_uid" ]] || stop "sh does not run as dev"
    "${as_agy[@]}" git --version >/dev/null || stop "git does not run"
    [[ "$("${as_agy[@]}" env "PATH=$BY_NAME" python3 -c 'import os; print(os.getuid())')" == "$dev_uid" ]] ||
        stop "python3 does not run as dev"
    [[ "$("${as_agy[@]}" env "PATH=$BY_NAME" node -p 'process.getuid()')" == "$dev_uid" ]] ||
        stop "node does not run as dev"
    if as_dev setpriv --reuid="$agy_uid" true 2>/dev/null; then stop "commands can become agy"; fi
    rm "$secret"
    # From there, agy would start tool servers and hooks. Its own tools for files can write in its home.
    if "${as_agy[@]}" touch "$GEMINI/config/written-by-start" 2>/dev/null; then stop "agy can change its configuration"; fi
    if "${as_agy[@]}" mv "$GEMINI/config" "$GEMINI/moved" 2>/dev/null; then stop "agy can replace its configuration"; fi
    if "${as_agy[@]}" touch "$CACHE/python/written-by-start" 2>/dev/null; then stop "agy can unpack its Python"; fi
    if "${as_agy[@]}" rmdir "$CACHE/python" 2>/dev/null; then stop "agy can replace the folder of its Python"; fi
    "${as_agy[@]}" touch "$GEMINI/config/projects/written-by-start" || stop "agy cannot write its projects"
    rm "$GEMINI/config/projects/written-by-start"
}
check_shared_files() {
    local file=$shared/written-by-start
    "${as_agy[@]}" touch "$file" || stop "agy cannot write in the shared folder"
    "${as_agy[@]}" bash -c "echo dev >> $file" || stop "commands cannot change the files of agy"
    as_dev rm "$file"
    as_dev touch "$file" || stop "commands cannot write in the shared folder"
    "${as_agy[@]}" cp /etc/hostname "$file" || stop "agy cannot change the files of its commands"
    rm "$file"
}
# From these folders, agy starts programs as its own user. To move away a folder around them would be as
# good as to change them.
check_read_only() {
    local path folder
    for path in "${read_only[@]}"; do
        [[ -d "$path" ]] || stop "$path is not a folder"
        if as_dev touch "$path/written-by-start" 2>/dev/null; then stop "commands can change $path"; fi
        if "${as_agy[@]}" touch "$path/written-by-start" 2>/dev/null; then stop "agy can change $path"; fi
        folder=$path
        while [[ "$folder" == "$shared"/* ]]; do
            if as_dev mv "$folder" "$folder.moved" 2>/dev/null; then stop "commands can move $folder"; fi
            folder=$(dirname -- "$folder")
        done
    done
}
check_network() {
    local agy_only=https://${agy_hosts[0]} dev_host=https://${dev_hosts[0]}
    "${as_agy[@]}" curl -sS --max-time 15 -o /dev/null "$agy_only" || stop "agy does not reach $agy_only"
    as_dev curl -sS --max-time 15 -o /dev/null "$dev_host" || stop "commands do not reach $dev_host"
    if as_dev curl -s --max-time 5 -o /dev/null "$agy_only"; then stop "commands reach $agy_only"; fi
    if as_dev curl -s --max-time 5 -o /dev/null --proxy "http://127.0.0.1:$AGY_PORT" "$agy_only"; then
        stop "commands reach the proxy of agy"
    fi
    if as_dev curl -s --max-time 5 -o /dev/null --noproxy '*' "$dev_host"; then stop "commands get around the proxy"; fi
    if "${as_agy[@]}" curl -s --max-time 5 -o /dev/null --noproxy '*' "$agy_only"; then stop "agy gets around the proxy"; fi
    [[ -n "$relay" ]] || return 0
    # Any answer will do, even a refusal.
    as_dev curl -sS --max-time 15 -o /dev/null "http://$relay" || stop "commands do not reach the asset relay"
    if "${as_agy[@]}" curl -s --max-time 5 -o /dev/null "http://$relay"; then stop "agy reaches the asset relay"; fi
}

umask 002
mkdir -p "$LOG"
# On a Mac, the shared folder does not belong to `dev`, and git would refuse to work in it.
git config --system --add safe.directory '*'
start_firewall
# agy encrypts a part of its hello, and does not work without that. The other proxy refuses it.
start_proxy "$AGY_PORT" --allow-encrypted-hello "${agy_hosts[@]}"
start_proxy "$DEV_PORT" "${dev_hosts[@]}"
replace_programs
share_folder
clean_home
check_login
check_shared_files
check_read_only
check_network
echo "login: protected (agy reaches ${agy_hosts[*]}; its commands reach ${dev_hosts[*]}${relay:+ and the asset relay $relay})"

# The command itself is agy's side: the adapter, which starts agy.
command=$(command -v "$1")
shift
ready=1
code=0
"${as_agy[@]}" env "PATH=$BY_NAME" "$command" "$@" || code=$?
# Which hosts were refused, and how often. The container's log shows it, not the agent.
sort "$LOG"/*.log | uniq -c | grep Refused || true
exit "$code"
