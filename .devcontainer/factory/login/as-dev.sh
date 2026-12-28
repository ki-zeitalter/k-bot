#!/usr/local/libexec/login/dash
# Stands in for bash, sh and git in the container in which `agy` works with a Google login (ADR 0007);
# start.sh puts it there. If `agy`'s user starts one of them, it runs as `dev` instead, who cannot read
# the login, and with new variables. For all other users nothing changes.
case "$0" in *bash) name=bash ;; *git) name=git ;; *) name=dash ;; esac
real=/usr/local/libexec/login/$name
if [ "$(/usr/bin/id -u)" = "@AGY_UID@" ]; then
    # So that agy and its commands can change each other's files.
    umask 002
    exec /usr/bin/setpriv --reuid=@DEV_UID@ --regid=@DEV_GID@ --clear-groups \
        --inh-caps=-all --ambient-caps=-all /usr/bin/env -i @VARIABLES@ "$real" "$@"
fi
exec "$real" "$@"
