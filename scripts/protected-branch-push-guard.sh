#!/bin/sh
# git pre-push hook: inside the Agent Dev Container, nothing is pushed to main.
#
# Pushes from the container (where coding agents run) to the protected branch are rejected
# here. Outside the container (AGENT_DEV_CONTAINER unset) the hook allows everything, so
# developers pushing from the host are unaffected. Installed as .git/hooks/pre-push by
# `scripts/agent-container setup`. See ADR 0001.
#
# For other branches it explains GitHub's message "Bypassed rule violations", which agents
# otherwise report as a surprise. The ruleset behind it is in docs/software-factory/setup.md.
#
# git passes one line per pushed ref on stdin:
#     <local ref> <local sha> <remote ref> <remote sha>
[ "${AGENT_DEV_CONTAINER:-}" = 1 ] || exit 0

blocked=
bypasses=
while read -r _local_ref _local_sha remote_ref _remote_sha; do
    case "$remote_ref" in
        refs/heads/main) blocked="$blocked $remote_ref" ;;
        refs/heads/factory/*) ;; # not covered by the ruleset
        refs/heads/*) bypasses=1 ;;
    esac
done

if [ -z "$blocked" ]; then
    [ -z "$bypasses" ] || cat >&2 <<'NOTE'
[ProtectedBranchPushGuard] GitHub will report "Bypassed rule violations" for this branch. That is the normal result: the ruleset "other branches" limits the software factory's App, and the code owner lets agents push feature branches with their account. It needs no mention to the user. A bypass reported for main or a tag does.
NOTE
    exit 0
fi
echo "[ProtectedBranchPushGuard] Blocked: pushing to$blocked is not allowed from the Agent Dev Container. Push a feature branch and open a pull request instead." >&2
exit 1
