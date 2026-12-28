# The factory image (docs/software-factory.md): the Agent Dev Container's image with Chromium, a
# firewall that allows only the hosts each container is started with, Google's agent CLI `agy`, and
# Claude Code allowed to run without permission checks, because no human is there to answer.
# scripts/factory/build-image.ts builds both images and passes the versions.
ARG BASE_IMAGE
FROM ${BASE_IMAGE}

ARG AGY_VERSION
ARG CLAUDE_CODE_VERSION
ARG PLAYWRIGHT_VERSION

# At build time, because the firewall blocks the download later.
RUN npx -y "playwright@${PLAYWRIGHT_VERSION}" install chromium \
    && chown -R dev "$PLAYWRIGHT_BROWSERS_PATH" \
    && rm -rf /root/.npm

# In the image whatever the agent of a run is, so that runs with the fake agent show that it works.
COPY install-agy.sh agy-checksums /usr/local/lib/install-agy/
RUN bash /usr/local/lib/install-agy/install-agy.sh "$AGY_VERSION" /opt/agy \
    && ln -s /opt/agy/antigravity /usr/local/bin/agy

# These replace the files of the Agent Dev Container.
COPY managed-settings.json /etc/claude-code/managed-settings.json
COPY entrypoint.sh verify.sh /usr/local/lib/agent-container/
COPY login /usr/local/lib/agent-container/login
RUN chmod 0755 /usr/local/lib/agent-container/*.sh /usr/local/lib/agent-container/login/*.sh

# Only for runs with a Google login (ADR 0007): `agy` and the proxies run as users of their own there.
RUN useradd --uid 61001 --gid "$(id -g dev)" --create-home --shell /usr/sbin/nologin agy \
    && useradd --uid 61002 --user-group --no-create-home --shell /usr/sbin/nologin agy-proxy \
    && chmod 0700 /home/agy

# For verify.sh.
ENV IMAGE_AGY_VERSION=${AGY_VERSION} \
    IMAGE_CLAUDE_CODE_VERSION=${CLAUDE_CODE_VERSION} \
    IMAGE_PLAYWRIGHT_VERSION=${PLAYWRIGHT_VERSION}
