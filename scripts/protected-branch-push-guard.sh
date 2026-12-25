#!/bin/sh
# git pre-push hook: inside the Agent Dev Container, nothing is pushed to develop or main.
#
# Pushes from the container (where coding agents run) to the protected branches are rejected
# here. Outside the container (AGENT_DEV_CONTAINER unset) the hook allows everything, so
# developers pushing from the host are unaffected. Installed as .git/hooks/pre-push by
# `scripts/agent-container setup`. See ADR 0001.
#
# git passes one line per pushed ref on stdin:
#     <local ref> <local sha> <remote ref> <remote sha>
[ "${AGENT_DEV_CONTAINER:-}" = 1 ] || exit 0

blocked=
while read -r _local_ref _local_sha remote_ref _remote_sha; do
    case "$remote_ref" in
        refs/heads/develop|refs/heads/main) blocked="$blocked $remote_ref" ;;
    esac
done

[ -z "$blocked" ] && exit 0
echo "[ProtectedBranchPushGuard] Blocked: pushing to$blocked is not allowed from the Agent Dev Container. Push a feature branch and open a pull request instead." >&2
exit 1
