#!/usr/bin/env bash
# Installs Google's agent CLI, `agy`, while the factory image is built. Fails if the download does not
# have the SHA-256 stored in agy-checksums beside this script, or if none is stored for it.
#
#   install-agy.sh <version> <folder>
#
# To change the version, change agy-version and agy-checksums together. GitHub states the checksums of
# a release as `digest`:
#   gh api repos/google-antigravity/antigravity-cli/releases/tags/<version> \
#       --jq '.assets[] | "\(.digest)  \(.name)"'
# They show that a file has not changed since then, not that Google built it.
set -euo pipefail

VERSION=${1:?}
FOLDER=${2:?}
LIB=$(cd -- "$(dirname -- "$0")" && pwd -P)

architecture=$(dpkg --print-architecture)
case "$architecture" in
    amd64) file=agy_cli_linux_x64.tar.gz ;;
    arm64) file=agy_cli_linux_arm64.tar.gz ;;
    *) echo "There is no agy for this processor: $architecture" >&2; exit 1 ;;
esac
if ! checksum=$(grep -E "^[0-9a-f]{64}  $file\$" "$LIB/agy-checksums"); then
    echo "agy-checksums has no checksum for $file." >&2
    exit 1
fi

download=$(mktemp -d)
trap 'rm -rf "$download"' EXIT
cd "$download"
curl -fsSL --retry 3 -o "$file" \
    "https://github.com/google-antigravity/antigravity-cli/releases/download/$VERSION/$file"
sha256sum --check --strict - <<< "$checksum"

# As root, this gives the folder to root, so that neither the agent nor an update can change it.
install -d -m 0755 "$FOLDER"
tar -xzf "$file" -C "$FOLDER" --no-same-owner antigravity
chmod 0755 "$FOLDER/antigravity"
