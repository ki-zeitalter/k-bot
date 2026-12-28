#!/usr/local/libexec/login/dash
# Stands in for every program that `agy` looks up by its name, such as the Python of its workflows, in
# a container with a Google login (ADR 0007). start.sh links to it once for each program and gives
# `agy` only these links as its PATH. The program runs as `dev`, who cannot read the login.
umask 002
exec /usr/bin/setpriv --reuid=@DEV_UID@ --regid=@DEV_GID@ --clear-groups \
    --inh-caps=-all --ambient-caps=-all /usr/bin/env -i @VARIABLES@ "${0##*/}" "$@"
