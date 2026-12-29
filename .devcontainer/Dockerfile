# Agent Dev Container: the only place Claude Code runs on this repository (ADR 0001), except in
# factory runs, whose image is built from this one (ADR 0003).
# Toolchain for a three.js/Vite project: Node.js, npm, git, gh, Claude Code, Repowise and the
# system libraries Playwright's Chromium needs (the browsers themselves are installed by
# `scripts/agent-container setup` into a volume, matching the project's Playwright version).
FROM node:26-bookworm

ARG USER_UID=1000
ARG USER_GID=1000
ARG CLAUDE_CODE_VERSION=latest
# The version in scripts/repowise-version, which the Repowise gate insists on.
ARG REPOWISE_SPEC="repowise==0.65.0"
# Repowise does not pin its own dependencies. The date does, as in .github/actions/install-repowise.
ARG REPOWISE_EXCLUDE_NEWER=2026-12-25T00:00:00Z
ARG PLAYWRIGHT_VERSION=latest

ENV DEBIAN_FRONTEND=noninteractive

RUN apt-get update \
    && apt-get install -y --no-install-recommends \
        ca-certificates curl git jq less nano nftables iproute2 procps \
    && install -d -m 0755 /etc/apt/keyrings \
    && curl -fsSL https://cli.github.com/packages/githubcli-archive-keyring.gpg -o /etc/apt/keyrings/githubcli-archive-keyring.gpg \
    && echo "deb [arch=$(dpkg --print-architecture) signed-by=/etc/apt/keyrings/githubcli-archive-keyring.gpg] https://cli.github.com/packages stable main" \
        > /etc/apt/sources.list.d/github-cli.list \
    && apt-get update \
    && apt-get install -y --no-install-recommends gh \
    && rm -rf /var/lib/apt/lists/*

COPY --from=ghcr.io/astral-sh/uv:latest /uv /uvx /usr/local/bin/

# Repowise depends on tree-sitter-gdscript, which ships no Linux ARM wheel and whose sdist lacks
# tree_sitter/parser.h. Provide the header of a tree-sitter release with the same ABI (14) so the
# sdist builds on Apple Silicon and ARM Windows machines.
RUN install -d /usr/local/include/tree_sitter \
    && curl -fsSL https://raw.githubusercontent.com/tree-sitter/tree-sitter/v0.24.7/lib/src/parser.h \
        -o /usr/local/include/tree_sitter/parser.h

# Global tools, installed system-wide so they survive container rebuilds without a home volume.
# uv brings its own Python for Repowise, so the Node base image stays unchanged.
RUN npm install -g --allow-scripts=@anthropic-ai/claude-code "@anthropic-ai/claude-code@${CLAUDE_CODE_VERSION}" \
    && UV_PYTHON_INSTALL_DIR=/opt/uv-python UV_TOOL_DIR=/opt/uv-tools UV_TOOL_BIN_DIR=/usr/local/bin \
        uv tool install --python 3.13 --exclude-newer "${REPOWISE_EXCLUDE_NEWER}" "${REPOWISE_SPEC}" \
    && npm cache clean --force

# Chromium's system libraries and fonts (installed at build time, which has open network). They change rarely across Playwright releases;
# rebuild with --build-arg PLAYWRIGHT_VERSION=<project version> if a browser fails to start.
RUN npx -y "playwright@${PLAYWRIGHT_VERSION}" install-deps chromium \
    && rm -rf /root/.npm /var/lib/apt/lists/*

# Non-root developer user with the host's UID/GID, so files written to the bind-mounted
# repository keep the developer's ownership. The base image's `node` user (UID 1000) is
# removed so a Linux host UID of 1000 does not collide. No sudo: the firewall is set up by
# the entrypoint as root before any developer process starts.
RUN userdel --remove node 2>/dev/null || true \
    && if ! getent group "${USER_GID}" >/dev/null; then groupadd --gid "${USER_GID}" dev; fi \
    && useradd --uid "${USER_UID}" --gid "${USER_GID}" --create-home --shell /bin/bash dev \
    && install -d -o "${USER_UID}" -g "${USER_GID}" /home/dev/.claude /home/dev/.config /home/dev/.config/gh \
        /home/dev/.config/fal \
        /home/dev/.cache /home/dev/.cache/ms-playwright

COPY gitconfig /etc/gitconfig
COPY managed-settings.json /etc/claude-code/managed-settings.json
COPY firewall.sh entrypoint.sh verify.sh verify-lib.sh firewall-allowlist.txt /usr/local/lib/agent-container/
RUN chmod 0755 /usr/local/lib/agent-container/*.sh

ENV AGENT_DEV_CONTAINER=1 \
    CLAUDE_CONFIG_DIR=/home/dev/.claude \
    CLAUDE_CODE_DISABLE_NONESSENTIAL_TRAFFIC=1 \
    DISABLE_AUTOUPDATER=1 \
    PLAYWRIGHT_BROWSERS_PATH=/home/dev/.cache/ms-playwright

ENTRYPOINT ["/usr/local/lib/agent-container/entrypoint.sh"]
