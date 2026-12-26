# The factory image (docs/software-factory.md): the Agent Dev Container's image with Chromium, a
# firewall that allows only the hosts each container is started with, and Claude Code allowed to run
# without permission checks, because no human is there to answer. scripts/factory/build-image.ts
# builds both images and passes the versions.
ARG BASE_IMAGE
FROM ${BASE_IMAGE}

ARG CLAUDE_CODE_VERSION
ARG PLAYWRIGHT_VERSION

# At build time, because the firewall blocks the download later.
RUN npx -y "playwright@${PLAYWRIGHT_VERSION}" install chromium \
    && chown -R dev "$PLAYWRIGHT_BROWSERS_PATH" \
    && rm -rf /root/.npm

# These replace the files of the Agent Dev Container.
COPY managed-settings.json /etc/claude-code/managed-settings.json
COPY entrypoint.sh verify.sh /usr/local/lib/agent-container/
RUN chmod 0755 /usr/local/lib/agent-container/*.sh

# For verify.sh.
ENV IMAGE_CLAUDE_CODE_VERSION=${CLAUDE_CODE_VERSION} \
    IMAGE_PLAYWRIGHT_VERSION=${PLAYWRIGHT_VERSION}
